import {
  associeContenu,
  schemaContenuAction,
  schemaContenuMessage,
  type AppareilsCompte,
  type ContenuAction,
  type ContenuMessage,
  type EnveloppeChiffree,
  type MessageClient,
  type PaquetsCompte,
} from "@unichat/shared";
import type { CleSignee, CleUnique, CodeSecurite, Correspondant, IdentitePrivee, IdentitePublique, Paquet } from "@unichat/chiffrement";
import { api } from "./api";
import { sousVerrou } from "./cles";
import type { Stockage } from "./stockage";

/**
 * Chiffrement des discussions (étape 3 : à deux au lot 3, groupes au lot 4, sans plus
 * aucun message en clair depuis le lot 8).
 *
 * Un contenu est scellé une fois sous une clé aléatoire ; cette clé (suivie
 * de l'identifiant du message, pour la lier à lui) part vers chaque appareil
 * du destinataire et vers mes autres appareils, par la session Double
 * Ratchet de chacun. Tout passe sous le verrou des clés : deux onglets ne
 * font jamais avancer la même session en même temps.
 */

const bibliotheque = () => import("@unichat/chiffrement");

/** Liste des appareils d'un compte : relue au plus toutes les 5 minutes, ou aussitôt après un refus du serveur. */
const FRAICHEUR = 5 * 60 * 1000;

interface Fiche {
  identite: AppareilsCompte["identite"] | null;
  appareils: number[];
  le: number;
}

interface AppareilLocal {
  numero: number | null;
}

export type Dechiffrement =
  | { type: "message"; contenu: ContenuMessage }
  | { type: "action"; contenu: ContenuAction }
  /** Pas de clé pour cet appareil (relié après l'envoi), ou session rompue. */
  | { type: "illisible" }
  /** Envoyé par cet appareil même : il a déjà le contenu. */
  | { type: "ignore" };

export type EnveloppeSortante = Extract<MessageClient, { t: "chiffre" }>;

/**
 * Pourquoi un contenu ne part pas : il ne part jamais en clair (lot 8).
 * « appareil » : cet appareil n'a pas (encore) ses clés ; « sans-cles » :
 * la personne n'a encore aucune clé, elle ne pourrait rien lire.
 */
export class ErreurChiffrement extends Error {
  constructor(
    readonly raison: "appareil" | "sans-cles",
    message: string,
  ) {
    super(message);
  }
}

/** À qui chiffrer : l'autre personne d'une discussion à deux, ou les membres d'un groupe. */
export interface Destination {
  conversation: string;
  /** Discussion à deux : l'autre personne (ou moi, discussion avec soi-même). */
  a?: string;
  groupe?: string;
  /** Comptes visés, moi exclu : mes autres appareils sont ajoutés d'office. */
  comptes: string[];
  /** Action de groupe réservée à un membre (vue unique ouverte). */
  pour?: string;
  /** Membres mentionnés (groupe) : en clair dans l'enveloppe, pour la sourdine. */
  mentions?: string[];
}

const cleCorrespondant = (compte: string, numero: number) => `correspondant:${compte}:${numero}`;
/** Identité retenue d'un correspondant : ses deux clés publiques, en base64, séparées par un point. */
const cleIdentite = (compte: string) => `identite:${compte}`;
/** Code vérifié : les deux identités telles qu'elles étaient au moment de la vérification. */
const cleVerification = (compte: string) => `verifie:${compte}`;
const empreinteDe = (signature: string, echange: string) => `${signature}.${echange}`;

/** Les clés d'un correspondant ont changé (lot 7) : la messagerie l'écrit dans les discussions concernées. */
export interface ChangementIdentite {
  compte: string;
  empreinte: string;
  /** Son code était vérifié : la vérification tombe, il faut la refaire. */
  verifie: boolean;
  /** Place de la ligne dans la discussion : juste avant le message qui a révélé le changement. */
  le: number;
}

export type EtatCode =
  /** Cet appareil n'a pas (encore) ses clés : pas de code à montrer. */
  | { etat: "non-relie" }
  /** La personne n'a encore aucune clé publiée. */
  | { etat: "sans-cles" }
  | { etat: "pret"; code: CodeSecurite; verifie: boolean };

export class Chiffreur {
  private readonly annuaire = new Map<string, Fiche>();

  constructor(
    private readonly db: Stockage,
    private readonly moi: string,
    private readonly onChangement?: (changement: ChangementIdentite) => void,
  ) {}

  /** Le serveur a refusé une liste d'appareils : on la relira avant de rechiffrer. */
  oublier(comptes: string[]): void {
    for (const id of comptes) this.annuaire.delete(id);
  }

  private async local(): Promise<{ identite: IdentitePrivee; numero: number; signees: CleSignee[] } | null> {
    const [identite, appareil, signees] = await Promise.all([
      this.db.get("cles", "identite") as Promise<IdentitePrivee | undefined>,
      this.db.get("cles", "appareil") as Promise<AppareilLocal | undefined>,
      this.db.get("cles", "signees") as Promise<CleSignee[] | undefined>,
    ]);
    if (!identite || !appareil?.numero) return null;
    return { identite, numero: appareil.numero, signees: signees ?? [] };
  }

  private async fiches(comptes: string[]): Promise<Map<string, Fiche>> {
    const maintenant = Date.now();
    const aLire = comptes.filter((id) => (this.annuaire.get(id)?.le ?? 0) < maintenant - FRAICHEUR);
    if (aLire.length) {
      const { comptes: lus } = await api.appareilsCles(aLire);
      const c = await bibliotheque();
      for (const id of aLire) {
        const lu = lus.find((x) => x.id === id);
        this.annuaire.set(id, { identite: lu?.identite ?? null, appareils: lu?.appareils ?? [], le: maintenant });
        // Un changement se voit dès que l'annuaire le montre, sans attendre le prochain message.
        if (lu?.identite && id !== this.moi) {
          const identite = { signature: c.depuisBase64(lu.identite.signature), echange: c.depuisBase64(lu.identite.echange), preuve: c.depuisBase64(lu.identite.preuve) };
          if (c.verifierIdentite(identite)) await this.epingler(id, identite);
        }
      }
    }
    return new Map(comptes.map((id) => [id, this.annuaire.get(id)!]));
  }

  /**
   * Identité d'un correspondant, épinglée au premier contact. Si elle change
   * (clés refaites, ou quelqu'un qui se fait passer pour lui), la nouvelle est
   * retenue, une vérification éventuelle tombe, et la messagerie l'écrit
   * dans les discussions (lot 7).
   */
  private async epingler(compte: string, identite: IdentitePublique, le = Date.now()): Promise<void> {
    const { versBase64 } = await bibliotheque();
    const empreinte = empreinteDe(versBase64(identite.signature), versBase64(identite.echange));
    const connue = (await this.db.get("cles", cleIdentite(compte))) as string | undefined;
    if (connue === empreinte) return;
    await this.db.put("cles", empreinte, cleIdentite(compte));
    if (!connue) return;
    const verifie = Boolean(await this.db.get("cles", cleVerification(compte)));
    await this.db.delete("cles", cleVerification(compte));
    await this.db.put("cles", Date.now(), `changement:${compte}`);
    this.onChangement?.({ compte, empreinte, verifie, le });
  }

  /**
   * Code de sécurité avec une personne : calculé sur mon identité et sur la
   * sienne telle que cet appareil l'a retenue, celle-là même qui sert à
   * chiffrer. Sans identité retenue, l'annuaire la fournit (et elle l'est).
   */
  async code(compte: string): Promise<EtatCode> {
    const local = await this.local();
    if (!local) return { etat: "non-relie" };
    if (!(await this.db.get("cles", cleIdentite(compte)))) {
      this.annuaire.delete(compte);
      await this.fiches([compte]);
    }
    const retenue = (await this.db.get("cles", cleIdentite(compte))) as string | undefined;
    if (!retenue) return { etat: "sans-cles" };
    const c = await bibliotheque();
    const [signature, echange] = retenue.split(".") as [string, string];
    const mienne = c.identitePublique(local.identite);
    const code = c.codeSecurite(
      { compte: this.moi, identite: mienne },
      { compte, identite: { signature: c.depuisBase64(signature), echange: c.depuisBase64(echange), preuve: new Uint8Array(0) } },
    );
    const paire = `${empreinteDe(c.versBase64(mienne.signature), c.versBase64(mienne.echange))}|${retenue}`;
    return { etat: "pret", code, verifie: (await this.db.get("cles", cleVerification(compte))) === paire };
  }

  /**
   * Marque le code comme vérifié, ou retire la marque. La paire d'identités
   * est gardée telle quelle : si l'une change, la marque ne vaut plus.
   */
  async marquerVerifie(compte: string, verifie: boolean): Promise<void> {
    if (!verifie) {
      await this.db.delete("cles", cleVerification(compte));
      return;
    }
    const local = await this.local();
    const retenue = (await this.db.get("cles", cleIdentite(compte))) as string | undefined;
    if (!local || !retenue) return;
    const c = await bibliotheque();
    const mienne = c.identitePublique(local.identite);
    await this.db.put("cles", `${empreinteDe(c.versBase64(mienne.signature), c.versBase64(mienne.echange))}|${retenue}`, cleVerification(compte));
  }

  /**
   * Enveloppe chiffrée. Sans clés sur cet appareil, ou vers une personne
   * qui n'en a aucune, une ErreurChiffrement : rien ne part en clair. Dans
   * un groupe, un membre sans clés ne reçoit simplement pas la clé du
   * contenu ; les autres, si.
   */
  chiffrer(d: Destination, id: string, genre: "message" | "action", contenu: ContenuMessage | ContenuAction): Promise<EnveloppeSortante> {
    return sousVerrou(this.moi, async () => {
      const c = await bibliotheque();
      const local = await this.local();
      if (!local) throw new ErreurChiffrement("appareil", "Cet appareil n'a pas encore les clés de votre compte : reliez-le pour écrire.");
      const { conversation } = d;
      const comptes = [...new Set([...d.comptes.filter((x) => x !== this.moi), this.moi])];
      const fiches = await this.fiches(comptes);
      if (!d.groupe && comptes.some((x) => x !== this.moi && !fiches.get(x)?.identite)) {
        throw new ErreurChiffrement("sans-cles", "Cette personne n'a pas encore de clés de chiffrement.");
      }

      // Appareils visés, et ceux avec qui aucune session n'est encore ouverte.
      const cibles: { compte: string; numero: number; correspondant?: Correspondant }[] = [];
      for (const compte of comptes) {
        for (const numero of fiches.get(compte)!.appareils) {
          if (compte === this.moi && numero === local.numero) continue;
          const correspondant = (await this.db.get("cles", cleCorrespondant(compte, numero))) as Correspondant | undefined;
          cibles.push({ compte, numero, correspondant });
        }
      }
      const sansSession = cibles.filter((x) => !x.correspondant?.sessions[0]?.ratchet.cks);
      const paquets = new Map<string, Paquet>();
      if (sansSession.length) {
        const demande = comptes
          .map((id) => ({ id, appareils: sansSession.filter((x) => x.compte === id).map((x) => x.numero) }))
          .filter((d) => d.appareils.length);
        const { comptes: recus } = await api.paquets(demande);
        for (const compte of recus) {
          for (const p of versPaquets(c, compte)) {
            // Un paquet mal signé, ou d'une autre identité que la mienne pour mes appareils, est écarté.
            if (!c.verifierPaquet(p.paquet)) continue;
            if (compte.id === this.moi && !c.memeIdentite(p.paquet.identite, c.identitePublique(local.identite))) continue;
            paquets.set(`${compte.id}:${p.numero}`, p.paquet);
          }
          const premier = paquets.get(`${compte.id}:${compte.appareils[0]?.numero}`);
          if (premier) await this.epingler(compte.id, premier.identite);
        }
      }

      const cle = c.aleatoire(32);
      const corps = c.sceller(cle, c.texteVersOctets(JSON.stringify(contenu)), c.texteVersOctets(associeContenu(id, conversation, this.moi)));
      const charge = c.assembler(cle, c.texteVersOctets(id));
      const cles: Record<string, Record<string, string>> = Object.fromEntries(comptes.map((compte) => [compte, {}]));
      for (const x of cibles) {
        const paquet = paquets.get(`${x.compte}:${x.numero}`);
        // Appareil disparu entre-temps : le serveur renverra la bonne liste.
        if (!x.correspondant?.sessions[0]?.ratchet.cks && !paquet) continue;
        const { correspondant, message } = c.chiffrer(x.correspondant, local.identite, charge, paquet);
        // Rangé avant que le message parte : une clé de message ne doit jamais servir deux fois.
        await this.db.put("cles", correspondant, cleCorrespondant(x.compte, x.numero));
        cles[x.compte]![String(x.numero)] = c.versBase64(message);
      }
      return {
        t: "chiffre",
        id,
        ...(d.groupe ? { groupe: d.groupe } : { a: d.a ?? this.moi }),
        ...(d.pour ? { pour: d.pour } : {}),
        ...(d.mentions?.length ? { mentions: d.mentions } : {}),
        genre,
        corps: c.versBase64(corps),
        cles,
      };
    });
  }

  /** Déchiffre un lot d'enveloppes, dans l'ordre du journal ; le résultat est indexé par identifiant. */
  dechiffrerLot(enveloppes: EnveloppeChiffree[]): Promise<Map<string, Dechiffrement>> {
    return sousVerrou(this.moi, async () => {
      const resultats = new Map<string, Dechiffrement>();
      if (enveloppes.length === 0) return resultats;
      const c = await bibliotheque();
      const local = await this.local();
      for (const e of enveloppes) {
        if (!local) {
          resultats.set(e.id, { type: "illisible" });
          continue;
        }
        if (e.de === this.moi && e.deAppareil === local.numero) {
          resultats.set(e.id, { type: "ignore" });
          continue;
        }
        resultats.set(e.id, await this.dechiffrerUne(c, local, e));
      }
      return resultats;
    });
  }

  private async dechiffrerUne(
    c: Awaited<ReturnType<typeof bibliotheque>>,
    local: { identite: IdentitePrivee; numero: number; signees: CleSignee[] },
    e: EnveloppeChiffree,
  ): Promise<Dechiffrement> {
    const brut = e.cles[String(local.numero)];
    if (!brut) return { type: "illisible" };
    let message: Uint8Array;
    try {
      message = c.depuisBase64(brut);
    } catch {
      return { type: "illisible" };
    }
    const exigences = c.exigencesOuverture(message);
    const unique = exigences?.cleUniqueId ? ((await this.db.get("cles", `unique:${exigences.cleUniqueId}`)) as CleUnique | undefined) : undefined;
    const cle = cleCorrespondant(e.de, e.deAppareil);
    const correspondant = (await this.db.get("cles", cle)) as Correspondant | undefined;

    let resultat;
    try {
      resultat = c.dechiffrer(correspondant, message, {
        identite: local.identite,
        cleSignee: (id) => local.signees.find((s) => s.id === id),
        cleUnique: (id) => (unique?.id === id ? unique : undefined),
      });
    } catch {
      return { type: "illisible" };
    }
    // La session a avancé : on la range, quoi qu'il advienne du contenu.
    await this.db.put("cles", resultat.correspondant, cle);
    if (resultat.cleUniqueUtilisee) await this.db.delete("cles", `unique:${resultat.cleUniqueUtilisee}`);
    if (resultat.nouvelleSession) await this.epingler(e.de, resultat.identite, e.le - 1);

    if (resultat.clair.length < 33 || c.octetsVersTexte(resultat.clair.slice(32)) !== e.id) return { type: "illisible" };
    try {
      const ouvert = c.ouvrir(resultat.clair.slice(0, 32), c.depuisBase64(e.corps), c.texteVersOctets(associeContenu(e.id, e.conversation, e.de)));
      const brutContenu = JSON.parse(c.octetsVersTexte(ouvert)) as unknown;
      // Signalisation d'un appel vocal (docs/FINDAY.md §12) : réservée à Finday, jamais montrée ici.
      // Écartée avant la validation, sinon elle deviendrait une bulle « illisible », un aperçu et un non-lu.
      if (typeof brutContenu === "object" && brutContenu !== null && (brutContenu as { t?: unknown }).t === "appel") return { type: "ignore" };
      if (e.genre === "message") {
        const lu = schemaContenuMessage.safeParse(brutContenu);
        return lu.success ? { type: "message", contenu: lu.data } : { type: "illisible" };
      }
      const lu = schemaContenuAction.safeParse(brutContenu);
      return lu.success ? { type: "action", contenu: lu.data } : { type: "illisible" };
    } catch {
      return { type: "illisible" };
    }
  }
}

function versPaquets(c: Awaited<ReturnType<typeof bibliotheque>>, compte: PaquetsCompte): { numero: number; paquet: Paquet }[] {
  const identite = { signature: c.depuisBase64(compte.identite.signature), echange: c.depuisBase64(compte.identite.echange), preuve: c.depuisBase64(compte.identite.preuve) };
  return compte.appareils.map((a) => ({
    numero: a.numero,
    paquet: {
      identite,
      cleSignee: { id: a.cleSignee.id, cle: c.depuisBase64(a.cleSignee.cle), signature: c.depuisBase64(a.cleSignee.signature) },
      ...(a.cleUnique ? { cleUnique: { id: a.cleUnique.id, cle: c.depuisBase64(a.cleUnique.cle) } } : {}),
    },
  }));
}
