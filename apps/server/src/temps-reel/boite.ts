import { DurableObject } from "cloudflare:workers";
import { DUREE_VIE_APPEL_SECONDES, envoyerFcm, lireCompteService } from "../lib/fcm";
import { autoriser } from "../lib/limites";
import {
  FERMETURE_SESSION,
  LIMITES_GROUPE,
  conversationDirecte,
  conversationGroupe,
  estGroupe,
  idGroupe,
  APPELS_PAR_HEURE,
  REVEILS_PAR_HEURE,
  TRAMES_RETIREES,
  schemaClient,
  type ContenuNotification,
  type EnveloppeChiffree,
  type Entree,
  type MessageClient,
  type MessageServeur,
  type Preference,
} from "@unichat/shared";
import { blocageEntre } from "../lib/blocages";
import { joindreChiffre, pousser } from "../lib/push";
import { vapid } from "../routes/push";
import { visibilites, type Visibilites } from "../lib/confidentialite";
import { membresDe } from "../lib/groupes";
import type { Bindings } from "../types";

/** Ce que chaque connexion garde avec elle, même après une mise en veille de l'objet. */
export interface Attache {
  sessionId: string;
  utilisateurId: string;
  expire: number;
  /** Connexion « Finday seul » (docs/FINDAY.md §15) : avis Finday uniquement. */
  finday?: boolean;
  /** Ouverture de la connexion (ms) : tient lieu de dernier signe tant qu'aucun maintien n'est arrivé. */
  ouvert?: number;
}

/** Étiquette des connexions « Finday seul », pour les retrouver sans relire chaque attache. */
const ETIQUETTE_FINDAY = "finday-seul";

/** Ce que la boîte diffuse aux connexions Finday seul : jamais rangé dans le journal. */
export type AvisFinday = Extract<MessageServeur, { t: "finday_bloc" | "finday_commande" }>;

type SansSeq<T> = T extends unknown ? Omit<T, "seq"> : never;
export type NouvelleEntree = SansSeq<Entree>;

const TRENTE_JOURS = 30 * 24 * 60 * 60 * 1000;
const TAILLE_LOT = 500;
const ENVOIS_MAX = 20;
/**
 * Les actions (réactions, votes, signalisation d'un appel : offre, réponse,
 * candidats ICE, fin) sont courtes et rafalées : un appel en émet une
 * trentaine en quelques secondes. Compteur à part, plus large, pour ne pas
 * couper un appel ; il ne touche pas au plafond des messages, et ne coûte
 * aucune écriture D1 (compteur en mémoire).
 */
const ACTIONS_MAX = 60;
const FENETRE_ENVOIS = 10 * 1000;
const HEURE = 60 * 60 * 1000;
/** Membres d'un groupe gardés en mémoire : « écrit… » ne relit pas la base à chaque frappe. */
const DUREE_CACHE_MEMBRES = 10 * 1000;
/** Accusés de remise envoyés par passage : on reste sous la limite de sous-requêtes. */
const ACCUSES_PAR_PASSAGE = 40;
/** Blocages gardés en mémoire, pour la même raison que les membres. */
const DUREE_CACHE_BLOCAGES = 10 * 1000;
const AUCUN_BLOCAGE = { jeBloque: false, ilBloque: false };
/**
 * Tous les clients envoient un maintien toutes les 25 s (une minute au plus pour
 * un onglet en arrière-plan). Une connexion muette au-delà est tenue pour morte :
 * téléphone passé sur un autre réseau, ordinateur en veille. Le serveur n'en voit
 * souvent jamais la fermeture, et le compte restait « en ligne » indéfiniment.
 */
const SILENCE_MAX = 90 * 1000;

function conversationDe(e: NouvelleEntree): string {
  if (e.type === "message") return e.message.conversation;
  if (e.type === "chiffre") return e.enveloppe.conversation;
  if (e.type === "groupe") return e.evenement.conversation;
  return e.conversation;
}

/**
 * Boîte aux lettres d'un utilisateur : un Durable Object par personne.
 *
 * Elle tient les WebSocket de ses appareils et un journal numéroté (messages
 * reçus et envoyés, accusés, réactions, suppressions, événements de groupe).
 * Chaque appareil indique jusqu'où il a reçu ; ce que tous ont reçu est
 * effacé. Le serveur ne garde donc les messages que le temps de les remettre,
 * 30 jours au plus.
 *
 * Les connexions utilisent l'API d'hibernation : un appareil connecté mais
 * silencieux ne consomme rien.
 */
export class Boite extends DurableObject<Bindings> {
  private readonly sql: SqlStorage;
  private readonly envoisRecents = new Map<string, number[]>();
  private readonly destinatairesConnus = new Set<string>();
  private readonly membresConnus = new Map<string, { ids: string[]; expire: number }>();
  private readonly blocagesConnus = new Map<string, { jeBloque: boolean; ilBloque: boolean; expire: number }>();

  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.preparerTables();
    // Le maintien de connexion des applications ne réveille pas l'objet.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  private preparerTables(): void {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS journal (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      contenu TEXT NOT NULL,
      expediteur TEXT,
      message_id TEXT,
      conversation TEXT,
      remis_envoye INTEGER NOT NULL DEFAULT 0,
      cree_le INTEGER NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS journal_message ON journal (message_id)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS appareils (
      session_id TEXT PRIMARY KEY,
      curseur INTEGER NOT NULL,
      vu_le INTEGER NOT NULL
    )`);
    this.sql.exec("CREATE TABLE IF NOT EXISTS etat (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL)");
  }

  // --- Connexion -------------------------------------------------------------

  override async fetch(requete: Request): Promise<Response> {
    if (requete.headers.get("Upgrade") !== "websocket") return new Response("WebSocket attendu.", { status: 426 });
    const attache: Attache = {
      sessionId: requete.headers.get("X-UniChat-Session") ?? "",
      utilisateurId: requete.headers.get("X-UniChat-Utilisateur") ?? "",
      expire: Number(requete.headers.get("X-UniChat-Expire") ?? "0"),
      ouvert: Date.now(),
    };
    if (!attache.sessionId || !attache.utilisateurId) return new Response("Session absente.", { status: 400 });
    // Page Finday : elle ne lit que les avis de synchronisation. Elle ne doit ni retenir le journal
    // (le serveur garderait des messages pour un appareil qui ne les prendra jamais) ni compter comme présence.
    if (new URL(requete.url).searchParams.get("finday") === "1") attache.finday = true;
    const { 0: client, 1: serveur } = new WebSocketPair();
    // Étiquette = session : on retrouve les connexions d'un appareil pour les fermer.
    this.ctx.acceptWebSocket(serveur, attache.finday ? [attache.sessionId, ETIQUETTE_FINDAY] : [attache.sessionId]);
    serveur.serializeAttachment(attache);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, donnees: string | ArrayBuffer): Promise<void> {
    const attache = ws.deserializeAttachment() as Attache;
    if (Date.now() > attache.expire) {
      ws.close(FERMETURE_SESSION, "Session expirée");
      return;
    }
    // Rien à traiter : ni bonjour (pas de journal), ni envoi. Le maintien de connexion est répondu sans réveil.
    if (attache.finday) return;
    let brut: unknown;
    try {
      brut = JSON.parse(typeof donnees === "string" ? donnees : new TextDecoder().decode(donnees));
    } catch {
      this.envoyer(ws, { t: "refuse", message: "Message illisible." });
      return;
    }
    const lecture = schemaClient.safeParse(brut);
    if (!lecture.success) {
      const id = typeof (brut as { id?: unknown })?.id === "string" ? (brut as { id: string }).id : undefined;
      if (TRAMES_RETIREES.includes(String((brut as { t?: unknown })?.t))) {
        this.envoyer(ws, { t: "refuse", id, code: "version", message: "Cette version d'UniChat n'est plus à jour : rechargez la page pour envoyer des messages." });
        return;
      }
      this.envoyer(ws, { t: "refuse", id, message: lecture.error.issues[0]?.message ?? "Message invalide." });
      return;
    }
    await this.traiter(ws, attache, lecture.data);
  }

  override async webSocketClose(ws: WebSocket, code: number, raison: string): Promise<void> {
    try {
      ws.close(code, raison);
    } catch {
      // Déjà fermée.
    }
    this.apresFermeture(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.apresFermeture(ws);
  }

  /**
   * Dernière connexion d'appareil fermée : « vu à » prend cette heure. Une page
   * Finday seul ne compte pas dans la présence : sa fermeture ne doit pas
   * dater « vu à » alors que le compte n'était pas en ligne.
   */
  private apresFermeture(ws: WebSocket): void {
    if ((ws.deserializeAttachment() as Attache | null)?.finday) return;
    const maintenant = Date.now();
    if (this.connexionsPleines().every((autre) => autre === ws || !this.vivante(autre, maintenant))) this.noterVu(maintenant);
  }

  private async traiter(ws: WebSocket, attache: Attache, m: MessageClient): Promise<void> {
    const moi = attache.utilisateurId;
    switch (m.t) {
      case "bonjour":
        return this.bonjour(ws, attache, m.depuis);
      case "recu":
        return this.recu(attache, m.jusqua);
      case "chiffre":
        return this.envoyerChiffre(ws, attache, m);
      case "lu": {
        const maintenant = Date.now();
        // L'auteur ne fait confiance à cet accusé que pour ses propres messages
        // de cette discussion (vérifié par son application).
        // Discussion à deux : ni blocage, et les deux ont gardé les confirmations
        // de lecture. Dans un groupe, la lecture est toujours confirmée.
        const direct = !estGroupe(m.conversation) && m.auteur !== moi;
        const retenu = direct && (this.bloqueDansUnSens(await this.blocage(moi, m.auteur)) || !(await this.visibilite(moi, m.auteur)).lectures);
        if (m.auteur !== moi && !retenu) {
          await this.boite(m.auteur).recevoir({
            type: "accuse",
            conversation: m.conversation,
            ids: m.ids,
            etat: "lu",
            par: moi,
            le: maintenant,
          });
        }
        this.ajouter({ type: "lu", conversation: m.conversation, ids: m.ids, le: maintenant });
        return;
      }
      case "ecrit": {
        const autres = await this.destinatairesPermis(m.conversation, moi);
        if (!autres) return;
        await Promise.allSettled(autres.map((id) => this.boite(id).signalerEcriture(moi, m.conversation)));
        return;
      }
      case "presence": {
        // Bloqué dans un sens ou dans l'autre : ni « en ligne » ni « vu à ».
        if (m.de !== moi && this.bloqueDansUnSens(await this.blocage(moi, m.de))) {
          this.envoyer(ws, { t: "presence", de: m.de, enLigne: false, vuLe: null });
          return;
        }
        if (m.de === moi) {
          this.envoyer(ws, { t: "presence", de: m.de, ...(await this.presence()) });
          return;
        }
        const permis = await this.visibilite(moi, m.de);
        if (!permis.vu && !permis.enLigne) {
          this.envoyer(ws, { t: "presence", de: m.de, enLigne: false, vuLe: null });
          return;
        }
        const etat = await this.boite(m.de).presence();
        this.envoyer(ws, { t: "presence", de: m.de, enLigne: permis.enLigne && etat.enLigne, vuLe: permis.vu ? etat.vuLe : null });
        return;
      }
      case "preference":
        return this.preference(ws, moi, m.conversation, m.preference);
      case "important": {
        // Comme les réglages : une affaire entre moi et mes appareils.
        if ((await this.participants(m.conversation, moi)) === null && !estGroupe(m.conversation)) {
          this.envoyer(ws, { t: "refuse", message: "Vous ne faites pas partie de cette discussion." });
          return;
        }
        this.ajouter({ type: "important", conversation: m.conversation, message: m.message, important: m.important, le: Date.now() });
        return;
      }
    }
  }

  /** Réglage d'une discussion : il ne concerne que moi, il ne va que dans ma boîte. */
  private preference(ws: WebSocket, moi: string, conversation: string, preference: Preference): void {
    if (!estGroupe(conversation)) {
      const [, x, y] = conversation.split(":");
      if (x !== moi && y !== moi) {
        this.envoyer(ws, { t: "refuse", message: "Vous ne faites pas partie de cette discussion." });
        return;
      }
    }
    this.ajouter({ type: "preference", conversation, preference, le: Date.now() });
  }

  /** L'appareil indique où il en est ; on lui envoie la suite du journal. */
  private bonjour(ws: WebSocket, attache: Attache, depuis: number | null): void {
    const maintenant = Date.now();
    // Appareil neuf : il reçoit tout ce qui est encore en attente.
    const plusAncien = this.sql.exec<{ m: number | null }>("SELECT MIN(seq) - 1 AS m FROM journal").one().m;
    const curseur = depuis ?? Math.max(0, plusAncien ?? 0);
    this.sql.exec(
      "INSERT OR REPLACE INTO appareils (session_id, curseur, vu_le) VALUES (?, ?, ?)",
      attache.sessionId,
      curseur,
      maintenant,
    );
    const lignes = this.sql
      .exec<{ seq: number; contenu: string }>("SELECT seq, contenu FROM journal WHERE seq > ? ORDER BY seq LIMIT ?", curseur, TAILLE_LOT)
      .toArray();
    const entrees = lignes.map((l) => ({ ...(JSON.parse(l.contenu) as NouvelleEntree), seq: l.seq }) as Entree);
    this.envoyer(ws, { t: "lot", entrees, fin: entrees.length < TAILLE_LOT });
  }

  /** Accusé de l'appareil : il a tout reçu jusqu'à ce numéro. */
  private async recu(attache: Attache, jusqua: number): Promise<void> {
    const maintenant = Date.now();
    this.sql.exec(
      "UPDATE appareils SET curseur = MAX(curseur, ?), vu_le = ? WHERE session_id = ?",
      jusqua,
      maintenant,
      attache.sessionId,
    );

    // Premier appareil à recevoir un message : l'expéditeur voit « remis ».
    const aRemettre = this.sql
      .exec<{ seq: number; message_id: string; expediteur: string; conversation: string }>(
        `SELECT seq, message_id, expediteur, conversation FROM journal
         WHERE seq <= ? AND type IN ('message', 'chiffre') AND remis_envoye = 0 AND expediteur <> ?
         ORDER BY seq`,
        jusqua,
        attache.utilisateurId,
      )
      .toArray();
    const groupes = new Map<string, { expediteur: string; conversation: string; ids: string[]; seqs: number[] }>();
    for (const l of aRemettre) {
      const cle = `${l.expediteur}|${l.conversation}`;
      const groupe = groupes.get(cle) ?? { expediteur: l.expediteur, conversation: l.conversation, ids: [], seqs: [] };
      groupe.ids.push(l.message_id);
      groupe.seqs.push(l.seq);
      groupes.set(cle, groupe);
    }
    // Au-delà, les accusés partiront au passage suivant.
    for (const groupe of [...groupes.values()].slice(0, ACCUSES_PAR_PASSAGE)) {
      try {
        await this.boite(groupe.expediteur).recevoir({
          type: "accuse",
          conversation: groupe.conversation,
          ids: groupe.ids,
          etat: "remis",
          par: attache.utilisateurId,
          le: maintenant,
        });
        for (const seq of groupe.seqs) this.sql.exec("UPDATE journal SET remis_envoye = 1 WHERE seq = ?", seq);
      } catch (erreur) {
        console.warn("accusé de remise non transmis", String(erreur));
      }
    }
    // Mes propres messages n'appellent pas d'accusé.
    this.sql.exec("UPDATE journal SET remis_envoye = 1 WHERE seq <= ? AND type IN ('message', 'chiffre') AND expediteur = ?", jusqua, attache.utilisateurId);
    this.nettoyer(maintenant);
  }

  /**
   * Discussion à deux chiffrée. Le serveur ne lit rien ; il vérifie ce
   * qu'il peut vérifier : les droits (existence, blocage), et que la clé du
   * contenu part bien vers chaque appareil inscrit, ni plus ni moins. Sinon
   * l'application reçoit la bonne liste, refait ses sessions et renvoie.
   */
  private async envoyerChiffre(ws: WebSocket, attache: Attache, m: Extract<MessageClient, { t: "chiffre" }>): Promise<void> {
    const maintenant = Date.now();
    const moi = attache.utilisateurId;
    if (!this.autoriserEnvoi(attache.sessionId, maintenant, m.genre)) {
      this.envoyer(ws, { t: "refuse", id: m.id, message: "Vous envoyez trop de messages. Patientez quelques secondes." });
      return;
    }
    // Comptes que l'enveloppe doit viser (tous leurs appareils), et ceux à qui elle parviendra.
    let conversation: string;
    let comptes: string[];
    let destinataires: string[];
    let mentions: string[] | undefined;
    if (m.groupe) {
      conversation = conversationGroupe(m.groupe);
      const autres = await this.participants(conversation, moi);
      if (!autres) {
        this.envoyer(ws, { t: "refuse", id: m.id, message: "Vous ne faites pas partie de ce groupe." });
        return;
      }
      if (m.pour && !autres.includes(m.pour)) {
        this.envoyer(ws, { t: "refuse", id: m.id, message: "Cette personne ne fait plus partie du groupe." });
        return;
      }
      destinataires = m.pour ? [m.pour] : autres;
      comptes = [...destinataires, moi];
      // Seuls des membres peuvent être mentionnés.
      if (m.mentions?.length) mentions = [...new Set(m.mentions)].filter((id) => autres.includes(id));
    } else {
      const a = m.a!;
      conversation = conversationDirecte(moi, a);
      comptes = a === moi ? [moi] : [a, moi];
      destinataires = a === moi ? [] : [a];
    }
    const annonces = m.groupe ? destinataires.length : m.a === moi ? 0 : 1;
    if (m.a && m.a !== moi) {
      if (!(await this.destinataireExiste(m.a))) {
        this.envoyer(ws, { t: "refuse", id: m.id, message: "Cette personne n'existe pas ou plus sur UniChat." });
        return;
      }
      const relation = await this.blocage(moi, m.a);
      if (relation.jeBloque) {
        this.envoyer(ws, { t: "refuse", id: m.id, message: "Vous avez bloqué ce contact. Débloquez-le pour lui écrire." });
        return;
      }
      // Comme en clair : un message à qui m'a bloqué est accepté sans lui parvenir ;
      // une action ne traverse un blocage dans aucun sens.
      if (relation.ilBloque || (m.genre === "action" && this.bloqueDansUnSens(relation))) destinataires = [];
    }

    // Renvoi après une coupure : déjà accepté, on confirme sans redistribuer.
    const deja = this.sql
      .exec<{ contenu: string }>("SELECT contenu FROM journal WHERE message_id = ? AND type IN ('chiffre', 'chiffre_action') AND expediteur = ?", m.id, moi)
      .toArray()[0];
    if (deja) {
      const { enveloppe } = JSON.parse(deja.contenu) as { enveloppe: EnveloppeChiffree };
      this.envoyer(ws, { t: "accepte", id: m.id, le: enveloppe.le, destinataires: annonces });
      return;
    }

    const { results } = await this.env.DB.prepare(
      "SELECT utilisateur_id, numero, session_id FROM appareils_cles WHERE utilisateur_id IN (SELECT value FROM json_each(?1))",
    )
      .bind(JSON.stringify(comptes))
      .all<{ utilisateur_id: string; numero: number; session_id: string | null }>();
    const emetteur = results.find((a) => a.utilisateur_id === moi && a.session_id === attache.sessionId);
    if (!emetteur) {
      this.envoyer(ws, { t: "refuse", id: m.id, code: "non_relie", message: "Cet appareil n'a pas les clés du compte : reliez-le pour écrire." });
      return;
    }
    const attendus: Record<string, number[]> = {};
    for (const id of comptes) {
      attendus[id] = results
        .filter((a) => a.utilisateur_id === id && !(id === moi && a.numero === emetteur.numero))
        .map((a) => a.numero)
        .sort((x, y) => x - y);
    }
    const vises = (id: string) => Object.keys(m.cles[id] ?? {}).map(Number).sort((x, y) => x - y);
    const conforme =
      Object.keys(m.cles).every((id) => comptes.includes(id)) && comptes.every((id) => vises(id).join(",") === attendus[id]!.join(","));
    if (!conforme) {
      this.envoyer(ws, { t: "refuse", id: m.id, code: "appareils", message: "Les appareils de la discussion ont changé.", appareils: attendus });
      return;
    }

    // Offre d'appel : une seule écriture D1 par envoi marqué, et seulement s'il
    // doit parvenir à quelqu'un (un envoi vers un contact qui m'a bloqué ne
    // réveille personne). Placé après la détection du renvoi : une retransmission
    // après coupure ne compte pas deux fois.
    // Les appels se font à deux : dans un groupe, l'indice réveillerait chaque membre.
    if (m.urgence && m.groupe) {
      this.envoyer(ws, { t: "refuse", id: m.id, message: "L'indice d'urgence n'est accepté que dans une discussion à deux." });
      return;
    }
    if (m.urgence && destinataires.length > 0) {
      const limite = await autoriser(this.env.DB, `appel:${moi}`, APPELS_PAR_HEURE, HEURE, maintenant);
      if (!limite.ok) {
        this.envoyer(ws, { t: "refuse", id: m.id, message: "Trop d'appels récemment. Réessayez dans quelques minutes." });
        return;
      }
    }

    // Réveil discret (réaction) : borné par compte. Au-delà, l'action est remise
    // sans réveiller personne ; elle n'est jamais refusée pour autant.
    const reveil =
      m.reveil === true && destinataires.length > 0 && (await autoriser(this.env.DB, `reveil:${moi}`, REVEILS_PAR_HEURE, HEURE, maintenant)).ok;

    // Chaque boîte ne reçoit que les clés de ses propres appareils.
    const enveloppe = (pour: string): EnveloppeChiffree => ({
      id: m.id,
      conversation,
      de: moi,
      deAppareil: emetteur.numero,
      a: m.groupe ?? m.a!,
      ...(mentions?.length ? { mentions } : {}),
      genre: m.genre,
      ...(m.urgence ? { urgence: m.urgence } : {}),
      ...(reveil ? { reveil: true as const } : {}),
      corps: m.corps,
      cles: m.cles[pour] ?? {},
      le: maintenant,
    });
    await Promise.all(destinataires.map((id) => this.distribuer([id], { type: "chiffre", enveloppe: enveloppe(id) })));
    this.ajouter({ type: "chiffre", enveloppe: enveloppe(moi) });
    this.envoyer(ws, { t: "accepte", id: m.id, le: maintenant, destinataires: annonces });
  }

  /**
   * Les autres participants d'une discussion, ou null si je n'en fais pas
   * partie. Un groupe est vérifié dans la base : un ancien membre ne peut plus
   * y écrire.
   */
  private async participants(conversation: string, moi: string): Promise<string[] | null> {
    if (estGroupe(conversation)) {
      const groupeId = idGroupe(conversation);
      const connu = this.membresConnus.get(groupeId);
      let ids: string[];
      if (connu && connu.expire > Date.now()) ids = connu.ids;
      else {
        ids = (await membresDe(this.env.DB, groupeId)).map((membre) => membre.id);
        this.membresConnus.set(groupeId, { ids, expire: Date.now() + DUREE_CACHE_MEMBRES });
      }
      if (!ids.includes(moi)) return null;
      return ids.filter((id) => id !== moi).slice(0, LIMITES_GROUPE.membres);
    }
    const [, x, y] = conversation.split(":");
    if (x !== moi && y !== moi) return null;
    const autre = x === moi ? y! : x!;
    return autre === moi ? [] : [autre];
  }

  /**
   * Participants à qui transmettre réactions, suppressions et « écrit… » :
   * dans une discussion à deux, personne si un blocage existe dans un sens ou
   * dans l'autre. Les groupes ne sont pas concernés, comme dans WhatsApp.
   */
  private async destinatairesPermis(conversation: string, moi: string): Promise<string[] | null> {
    const autres = await this.participants(conversation, moi);
    if (!autres || estGroupe(conversation) || autres.length === 0) return autres;
    return this.bloqueDansUnSens(await this.blocage(moi, autres[0]!)) ? [] : autres;
  }

  private async blocage(moi: string, autre: string): Promise<{ jeBloque: boolean; ilBloque: boolean }> {
    if (autre === moi) return AUCUN_BLOCAGE;
    // Une boîte n'appartient qu'à une personne : l'autre suffit comme clé.
    const connu = this.blocagesConnus.get(autre);
    if (connu && connu.expire > Date.now()) return connu;
    const relation = await blocageEntre(this.env.DB, moi, autre);
    this.blocagesConnus.set(autre, { ...relation, expire: Date.now() + DUREE_CACHE_BLOCAGES });
    return relation;
  }

  /**
   * Relu à chaque fois, sans cache : quand quelqu'un cache sa présence, cela
   * doit valoir tout de suite pour tous. Une lecture D1 par demande de
   * présence (toutes les 30 s par discussion ouverte) reste peu de chose.
   */
  private visibilite(moi: string, autre: string): Promise<Visibilites> {
    return visibilites(this.env.DB, moi, autre);
  }

  private bloqueDansUnSens(r: { jeBloque: boolean; ilBloque: boolean }): boolean {
    return r.jeBloque || r.ilBloque;
  }

  private async distribuer(destinataires: string[], entree: NouvelleEntree): Promise<void> {
    const resultats = await Promise.allSettled(destinataires.map((id) => this.boite(id).recevoir(entree, id)));
    for (const r of resultats) if (r.status === "rejected") console.warn("remise impossible", String(r.reason));
  }

  // --- Appels des autres boîtes et du serveur (RPC) -------------------------------

  /** `proprietaire` : à qui appartient cette boîte (elle ne connaît pas son propre nom). */
  async recevoir(entree: NouvelleEntree, proprietaire?: string): Promise<void> {
    if (entree.type === "blocage") this.blocagesConnus.delete(entree.personne);
    this.ajouter(entree);
    // La notification part sans retarder l'expéditeur.
    if (!proprietaire) return;
    const echec = (e: unknown) => console.warn("notification non envoyée", String(e));
    if (entree.type === "chiffre" && entree.enveloppe.genre === "message" && entree.enveloppe.de !== proprietaire) {
      const e = entree.enveloppe;
      this.ctx.waitUntil(
        this.notifier(proprietaire, { conversation: e.conversation, de: e.de, mentions: e.mentions, resume: "Nouveau message", enveloppe: e }).catch(echec),
      );
    }
    // Offre d'appel : réveil Finday d'urgence. Ni sourdine ni Web Push : une
    // sonnerie qui attendrait la fin d'une sourdine n'aurait plus d'objet, et
    // le web reçoit l'offre par son WebSocket.
    if (entree.type === "chiffre" && entree.enveloppe.genre === "action" && entree.enveloppe.urgence === "appel" && entree.enveloppe.de !== proprietaire) {
      this.ctx.waitUntil(this.reveillerFinday(proprietaire, entree.enveloppe.conversation, Date.now(), "appel").catch(echec));
    }
    // Action marquée pour réveiller (réaction) : Finday se synchronise sans rien annoncer,
    // puis notifie s'il trouve une réaction à l'un de mes messages. Pas de Web Push : le web
    // ne montre pas les réactions en notification.
    if (entree.type === "chiffre" && entree.enveloppe.genre === "action" && entree.enveloppe.reveil && entree.enveloppe.de !== proprietaire) {
      this.ctx.waitUntil(this.reveillerDiscret(proprietaire, entree.enveloppe.conversation).catch(echec));
    }
  }

  /** Réveil discret de Finday, sauf discussion en sourdine. */
  private async reveillerDiscret(moi: string, conversation: string): Promise<void> {
    const maintenant = Date.now();
    const sourdine = this.sql
      .exec<{ valeur: string }>("SELECT valeur FROM etat WHERE cle = ?", `muet:${conversation}`)
      .toArray()[0];
    if (sourdine && Number(sourdine.valeur) > maintenant) return;
    await this.reveillerFinday(moi, conversation, maintenant, "action");
  }

  /**
   * Notification Web Push vers chaque appareil abonné (session encore valable).
   * Discussion en sourdine : rien, sauf si l'on m'y mentionne. L'application
   * n'affiche rien quand elle est déjà sous les yeux (service worker).
   */
  private async notifier(
    moi: string,
    message: { conversation: string; de: string; mentions?: string[]; resume: string; enveloppe?: EnveloppeChiffree },
  ): Promise<void> {
    const cles = vapid(this.env);
    const maintenant = Date.now();
    const sourdine = this.sql
      .exec<{ valeur: string }>("SELECT valeur FROM etat WHERE cle = ?", `muet:${message.conversation}`)
      .toArray()[0];
    if (sourdine && Number(sourdine.valeur) > maintenant && !message.mentions?.includes(moi)) return;

    // Appareils Finday : un message de réveil sans contenu, par Firebase.
    await this.reveillerFinday(moi, message.conversation, maintenant, undefined, message.de).catch((e) => console.warn("réveil Finday impossible", String(e)));
    if (!cles) return;

    // Chaque abonnement appartient à une session, donc à un appareil : il reçoit sa propre clé.
    const { results: abonnements } = await this.env.DB.prepare(
      `SELECT a.endpoint, a.p256dh, a.auth, k.numero FROM abonnements_push a JOIN sessions s ON s.id = a.session_id
       LEFT JOIN appareils_cles k ON k.session_id = a.session_id
       WHERE a.utilisateur_id = ?1 AND s.revoquee_le IS NULL AND s.expire_le > ?2 LIMIT 10`,
    )
      .bind(moi, maintenant)
      .all<{ endpoint: string; p256dh: string; auth: string; numero: number | null }>();
    if (abonnements.length === 0) return;

    const auteur = await this.env.DB.prepare("SELECT nom FROM utilisateurs WHERE id = ?1").bind(message.de).first<{ nom: string }>();
    const groupe = estGroupe(message.conversation)
      ? await this.env.DB.prepare("SELECT nom FROM groupes WHERE id = ?1").bind(idGroupe(message.conversation)).first<{ nom: string }>()
      : null;
    const nom = auteur?.nom ?? "Quelqu'un";
    const resume = message.resume;
    const notification: ContenuNotification = {
      titre: groupe ? groupe.nom : nom,
      corps: groupe ? `${nom} : ${resume}` : resume,
      conversation: message.conversation,
      pour: moi,
      auteur: nom,
    };
    await Promise.allSettled(
      abonnements.map(async (a) => {
        const statut = await pousser((entree, init) => fetch(entree, init), a, joindreChiffre(notification, message.enveloppe, a.numero), cles, maintenant);
        // Abonnement disparu (application désinstallée, permission retirée) : on l'oublie.
        if (statut === 404 || statut === 410) await this.env.DB.prepare("DELETE FROM abonnements_push WHERE endpoint = ?1").bind(a.endpoint).run();
      }),
    );
  }

  /**
   * Réveil des appareils Finday de ce compte (sessions valables). Rien n'est
   * envoyé tant que le secret FCM_COMPTE_SERVICE n'est pas posé.
   */
  private async reveillerFinday(moi: string, conversation: string, maintenant: number, urgence?: "appel" | "action", de?: string): Promise<void> {
    const compte = lireCompteService(this.env.FCM_COMPTE_SERVICE);
    if (!compte) return;
    const { results: jetons } = await this.env.DB.prepare(
      `SELECT j.jeton FROM jetons_fcm j JOIN sessions s ON s.id = j.session_id
       WHERE j.utilisateur_id = ?1 AND s.revoquee_le IS NULL AND s.expire_le > ?2 LIMIT 10`,
    )
      .bind(moi, maintenant)
      .all<{ jeton: string }>();
    await Promise.allSettled(
      jetons.map(async ({ jeton }) => {
        // Appel : données sans identifiant de discussion (Finday se synchronise et lit
        // l'offre), et durée de vie de 60 s, au-delà de laquelle l'offre serait périmée.
        const { jetonMort, erreur } =
          urgence === "appel"
            ? await envoyerFcm(compte, jeton, { type: "appel" }, (e, i) => fetch(e, i), maintenant, DUREE_VIE_APPEL_SECONDES)
            : urgence === "action"
              ? // Réaction : rien à annoncer d'avance, Finday lit l'action en se synchronisant.
                await envoyerFcm(compte, jeton, { type: "action", conversation }, (e, i) => fetch(e, i), maintenant)
              : // « de » : identifiant opaque de l'expéditeur, sans nom ni texte. Finday y lit le nom dans son
                // propre annuaire et affiche la notification sans attendre la synchronisation.
                await envoyerFcm(compte, jeton, { type: "message", conversation, ...(de ? { de } : {}) }, (e, i) => fetch(e, i), maintenant);
        if (erreur) console.warn("réveil Finday refusé par Google", erreur);
        if (jetonMort) await this.env.DB.prepare("DELETE FROM jetons_fcm WHERE jeton = ?1").bind(jeton).run();
      }),
    );
  }

  /** Blocage posé ou levé par quelqu'un : il s'applique tout de suite, sans attendre le cache. */
  async oublierBlocage(autre: string): Promise<void> {
    this.blocagesConnus.delete(autre);
  }

  async signalerEcriture(de: string, conversation: string): Promise<void> {
    this.diffuser({ t: "ecrit", de, conversation });
  }

  async presence(): Promise<{ enLigne: boolean; vuLe: number | null }> {
    const maintenant = Date.now();
    const connexions = this.connexionsPleines();
    const enLigne = connexions.some((ws) => this.vivante(ws, maintenant));
    const vu = this.sql.exec<{ valeur: string }>("SELECT valeur FROM etat WHERE cle = 'vu_le'").toArray()[0];
    let vuLe = vu ? Number(vu.valeur) : null;
    // Connexions mortes sans fermeture vue : leur dernier maintien dit quand l'appareil était là.
    if (!enLigne) for (const ws of connexions) vuLe = Math.max(vuLe ?? 0, this.dernierSigne(ws));
    return { enLigne, vuLe: vuLe || null };
  }

  /** Dernier signe de vie d'une connexion : son dernier maintien, ou son ouverture. */
  private dernierSigne(ws: WebSocket): number {
    let maintien = 0;
    try {
      maintien = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
    } catch {
      // Indisponible : l'ouverture seule sert de repère.
    }
    const ouvert = (ws.deserializeAttachment() as Attache | null)?.ouvert ?? 0;
    return Math.max(maintien, ouvert);
  }

  private vivante(ws: WebSocket, maintenant: number): boolean {
    return maintenant - this.dernierSigne(ws) < SILENCE_MAX;
  }

  /**
   * Avis Finday (bloc déposé ou retiré, résultat d'une commande) aux seules
   * connexions Finday seul. Éphémère : une page fermée relira les blocs à son retour.
   */
  async signalerFinday(avis: AvisFinday): Promise<void> {
    const texte = JSON.stringify(avis);
    for (const ws of this.ctx.getWebSockets(ETIQUETTE_FINDAY)) {
      try {
        ws.send(texte);
      } catch {
        // Fermée entre-temps.
      }
    }
  }

  /**
   * Commande du web rangée (docs/FINDAY.md §15) : les appareils connectés, dont
   * Finday ouverte, la lisent tout de suite. Sans cet avis, Finday au premier
   * plan dépendait du seul réveil Firebase : réglage « Recevoir les messages
   * quand Finday est fermée » coupé, ou secret FCM absent, et la commande
   * attendait le prochain retour dans l'application. Éphémère, sans contenu :
   * les autres clients l'ignorent.
   */
  async signalerCommandeFinday(): Promise<void> {
    this.diffuser({ t: "finday_attente" });
  }

  /** Session fermée (déconnexion, révocation) : ses connexions sont coupées et elle ne retient plus le journal. */
  async fermerSession(sessionId: string): Promise<void> {
    for (const ws of this.ctx.getWebSockets(sessionId)) {
      try {
        ws.close(FERMETURE_SESSION, "Session fermée");
      } catch {
        // Déjà fermée.
      }
    }
    this.sql.exec("DELETE FROM appareils WHERE session_id = ?", sessionId);
    this.nettoyer(Date.now());
  }

  /** Compte supprimé : connexions coupées, messages en attente et état effacés. */
  async toutEffacer(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(FERMETURE_SESSION, "Compte supprimé");
      } catch {
        // Déjà fermée.
      }
    }
    await this.ctx.storage.deleteAll();
    // Tables recréées vides : un message encore en route ne fait pas échouer l'expéditeur.
    this.preparerTables();
  }

  // --- Outils ----------------------------------------------------------------------

  private ajouter(e: NouvelleEntree): Entree {
    if (e.type === "preference" && e.preference.muetJusqua !== undefined) {
      if (e.preference.muetJusqua) {
        this.sql.exec("INSERT OR REPLACE INTO etat (cle, valeur) VALUES (?, ?)", `muet:${e.conversation}`, String(e.preference.muetJusqua));
      } else this.sql.exec("DELETE FROM etat WHERE cle = ?", `muet:${e.conversation}`);
    }
    const message = e.type === "message" ? e.message : e.type === "chiffre" ? e.enveloppe : null;
    const type = e.type === "chiffre" && e.enveloppe.genre === "action" ? "chiffre_action" : e.type;
    const { seq } = this.sql
      .exec<{ seq: number }>(
        `INSERT INTO journal (type, contenu, expediteur, message_id, conversation, cree_le)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING seq`,
        type,
        JSON.stringify(e),
        message?.de ?? null,
        message?.id ?? null,
        conversationDe(e),
        Date.now(),
      )
      .one();
    const entree = { ...e, seq } as Entree;
    this.diffuser({ t: "entree", entree });
    return entree;
  }

  /** On efface ce que tous les appareils ont reçu, et tout ce qui a plus de 30 jours. */
  private nettoyer(maintenant: number): void {
    this.sql.exec("DELETE FROM appareils WHERE vu_le < ?", maintenant - TRENTE_JOURS);
    const minimum = this.sql.exec<{ m: number | null }>("SELECT MIN(curseur) AS m FROM appareils").one().m;
    if (minimum !== null) this.sql.exec("DELETE FROM journal WHERE seq <= ?", minimum);
    this.sql.exec("DELETE FROM journal WHERE cree_le < ?", maintenant - TRENTE_JOURS);
  }

  private noterVu(maintenant: number): void {
    this.sql.exec("INSERT OR REPLACE INTO etat (cle, valeur) VALUES ('vu_le', ?)", String(maintenant));
  }

  private autoriserEnvoi(sessionId: string, maintenant: number, genre: "message" | "action"): boolean {
    const cle = genre === "action" ? `${sessionId}:action` : sessionId;
    const recents = (this.envoisRecents.get(cle) ?? []).filter((t) => maintenant - t < FENETRE_ENVOIS);
    if (recents.length >= (genre === "action" ? ACTIONS_MAX : ENVOIS_MAX)) return false;
    recents.push(maintenant);
    this.envoisRecents.set(cle, recents);
    return true;
  }

  private async destinataireExiste(id: string): Promise<boolean> {
    if (this.destinatairesConnus.has(id)) return true;
    const ligne = await this.env.DB.prepare("SELECT 1 AS ok FROM utilisateurs WHERE id = ?1 AND pseudo IS NOT NULL AND suspendu_le IS NULL").bind(id).first();
    if (ligne) this.destinatairesConnus.add(id);
    return Boolean(ligne);
  }

  private boite(utilisateurId: string) {
    return this.env.BOITE.get(this.env.BOITE.idFromName(utilisateurId));
  }

  private envoyer(ws: WebSocket, m: MessageServeur): void {
    try {
      ws.send(JSON.stringify(m));
    } catch {
      // Connexion fermée entre-temps : l'appareil récupérera tout à son retour.
    }
  }

  /** Connexions d'appareils UniChat ou Finday : toutes sauf les pages Finday seul. */
  private connexionsPleines(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => !(ws.deserializeAttachment() as Attache | null)?.finday);
  }

  private diffuser(m: MessageServeur): void {
    const texte = JSON.stringify(m);
    for (const ws of this.connexionsPleines()) {
      try {
        ws.send(texte);
      } catch {
        // idem
      }
    }
  }
}
