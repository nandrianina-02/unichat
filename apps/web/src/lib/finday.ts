import { deriver, type IdentitePrivee } from "@unichat/chiffrement";
import type { MetaBlocFinday, TypeSyncFinday } from "@unichat/shared";
import { ErreurApi, api } from "./api";

/*
 * Finday sur le web (docs/FINDAY.md) : les SMS, appels et noms de contacts du
 * téléphone arrivent en blocs chiffrés ; ce module les déchiffre avec la clé
 * tirée de l'identité du compte gardée par ce navigateur, et chiffre les
 * commandes d'envoi. Aucun contenu en clair ne quitte ce navigateur.
 */

// Chargé à la demande : le chiffrement ne retarde pas l'ouverture de l'application.
const bibliotheque = () => import("@unichat/chiffrement");

/** Étiquette de dérivation fixée par le contrat (§2) : la clé de synchronisation n'a pas d'autre usage. */
const INFO_SYNC = "Finday-sync-v1";

// --- Formats des blocs (§3) -----------------------------------------------------------

export interface ConversationSms {
  /** Identifiant opaque de la conversation. */
  c: string;
  /** Adresses des correspondants, normalisées par le téléphone. */
  a: string[];
  /** Date du dernier message. */
  d: number;
  /** Aperçu du dernier message. */
  p: string;
  /** Messages non lus. */
  n: number;
}

export interface MessageSms {
  id: string;
  d: number;
  /** r reçu, e envoyé, a en cours d'envoi, x échec. */
  b: "r" | "e" | "a" | "x";
  t: string;
  /** MMS : le contenu multimédia reste sur le téléphone. */
  m?: boolean;
  /** Emplacement (à partir de 1) de la SIM qui a envoyé ou reçu le message. */
  sim?: number;
  /** Accusé de réception d'un message envoyé : r remis, x non remis. Absent tant que l'opérateur n'a rien rapporté. */
  st?: "r" | "x";
}

/** SIM du téléphone (bloc `appareil/sim`, §3). */
export interface SimFinday {
  /** Emplacement, à partir de 1 : la valeur du champ `sim` des messages et des commandes. */
  e: number;
  /** Nom de la SIM ou de l'opérateur. */
  n: string;
  /** Numéro, quand le téléphone le connaît. */
  t?: string;
  /** SIM par défaut des SMS. */
  p?: boolean;
}

interface BlocSims {
  sims: SimFinday[];
}

/** Vignette d'un contact (bloc `photos/<i>`, §3) : JPEG en base64 standard. */
export interface PhotoFinday {
  t: string[];
  j: string;
}

interface BlocPhotos {
  photos: PhotoFinday[];
}

/** Vignettes par adresse normalisée, déjà sous forme d'URL « data: » prête pour une balise img. */
export type Photos = ReadonlyMap<string, string>;

export interface AppelFinday {
  id: string;
  n: string;
  d: number;
  /** Durée en secondes. */
  du: number;
  /** r reçu, e émis, m manqué, x refusé, b bloqué. */
  k: "r" | "e" | "m" | "x" | "b";
}

export interface ContactFinday {
  n: string;
  t: string[];
}

interface BlocIndex {
  conversations: ConversationSms[];
}
interface BlocMessages {
  messages: MessageSms[];
}
interface BlocAppels {
  appels: AppelFinday[];
}
interface BlocContacts {
  contacts: ContactFinday[];
}

/** Un bloc que ce navigateur ne sait pas lire : clé différente, bloc altéré, ou format d'une version plus récente. */
export class ErreurFinday extends Error {
  constructor(
    public readonly code: "illisible" | "version",
    message: string,
  ) {
    super(message);
  }
}

// --- Chiffrement ----------------------------------------------------------------------

/**
 * Clé de synchronisation tirée de l'identité du compte : la même fonction
 * `deriver` que le reste du chiffrement, et les mêmes paramètres que son
 * portage Kotlin dans Finday (docs/FINDAY.md, section 2).
 */
export async function cleSync(identite: IdentitePrivee): Promise<Uint8Array> {
  return deriver(identite.echange.secrete, new Uint8Array(32), INFO_SYNC, 32);
}

/** Déchiffre un bloc : les données associées l'attachent à sa place (type et nom), le serveur ne peut pas en échanger deux. */
export async function ouvrirBloc<T>(cle: Uint8Array, type: TypeSyncFinday, bloc: string, donnees: string): Promise<T> {
  const c = await bibliotheque();
  let json: unknown;
  try {
    const clair = c.ouvrir(cle, c.depuisBase64(donnees), c.texteVersOctets(`Finday-sync:${type}:${bloc}`));
    json = JSON.parse(c.octetsVersTexte(clair));
  } catch {
    throw new ErreurFinday("illisible", "Ce navigateur ne peut pas lire les données de Finday. Reliez-le de nouveau depuis Finday.");
  }
  if (typeof json !== "object" || json === null || (json as { v?: unknown }).v !== 1) {
    throw new ErreurFinday("version", "Ces données viennent d'une version de Finday plus récente que cette page. Rechargez la page.");
  }
  return json as T;
}

/** Chiffre le contenu d'une commande (§2, §4) : base64 de nonce puis texte chiffré. */
export async function chiffrerCommande(cle: Uint8Array, id: string, contenu: unknown): Promise<string> {
  const c = await bibliotheque();
  return c.versBase64(c.sceller(cle, c.texteVersOctets(JSON.stringify(contenu)), c.texteVersOctets(`Finday-commande:${id}`)));
}

// --- Adresses -------------------------------------------------------------------------

/**
 * Adresse ramenée à la forme du contrat : « +2613XXXXXXXX » pour un numéro
 * malgache, sinon l'adresse telle quelle (expéditeur alphanumérique). Sert à
 * rapprocher un numéro d'appel ou de contact, écrit de plusieurs façons, d'un
 * correspondant de conversation.
 */
export function normaliser(adresse: string): string {
  const brut = adresse.trim();
  if (/[A-Za-z]/.test(brut)) return brut;
  const chiffres = brut.replace(/[\s().-]/g, "");
  if (/^(\+|00)261\d{9}$/.test(chiffres)) return `+261${chiffres.slice(-9)}`;
  if (/^261\d{9}$/.test(chiffres)) return `+${chiffres}`;
  if (/^0\d{9}$/.test(chiffres)) return `+261${chiffres.slice(1)}`;
  return chiffres || brut;
}

/** « +261 34 12 345 67 » pour un numéro malgache, l'adresse telle quelle sinon. */
export function formaterAdresse(adresse: string): string {
  const m = /^\+261(\d{2})(\d{2})(\d{3})(\d{2})$/.exec(adresse);
  return m ? `+261 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : adresse;
}

/**
 * Adresse d'un nouveau destinataire, au format du contrat (§3), ou la raison du
 * refus. Un expéditeur alphanumérique ne reçoit pas de SMS et un numéro trop
 * court ou mal formé n'est pas composable : le téléphone échouerait sans le dire.
 */
export function adresseDestinataire(saisie: string): { adresse: string } | { erreur: string } {
  const brut = saisie.trim();
  if (!brut) return { erreur: "Saisissez un numéro ou choisissez un contact." };
  if (/[A-Za-z]/.test(brut)) return { erreur: "Un nom d'expéditeur ne peut pas recevoir de SMS : saisissez un numéro." };
  const adresse = normaliser(brut);
  if (adresse.startsWith("+261") && !/^\+2613\d{8}$/.test(adresse)) {
    return { erreur: "Numéro mobile malgache invalide : +261 3X XX XXX XX." };
  }
  if (!/^\+?\d{6,15}$/.test(adresse)) return { erreur: "Ce numéro n'est pas valide." };
  return { adresse };
}

/** « il y a 5 min », « il y a 3 h », « il y a 2 jours » : durée écoulée depuis une date. */
export function ilYa(duree: number): string {
  const minutes = Math.floor(duree / 60_000);
  if (minutes < 1) return "il y a moins d'une minute";
  if (minutes < 60) return `il y a ${minutes} min`;
  const heures = Math.floor(minutes / 60);
  if (heures < 48) return `il y a ${heures} h`;
  return `il y a ${Math.floor(heures / 24)} jours`;
}

/** Au-delà, un téléphone qui ne se synchronise plus est probablement éteint ou hors réseau. */
export const SYNC_ANCIENNE = 24 * 60 * 60 * 1000;

/** Brouillon d'une conversation pas encore connue de l'index : l'identifiant définitif vient du téléphone (§3). */
export const PREFIXE_NOUVELLE = "nouveau:";
export const nouvelleConversation = (adresse: string): ConversationSms => ({ c: PREFIXE_NOUVELLE + adresse, a: [adresse], d: Date.now(), p: "", n: 0 });
export const estNouvelleConversation = (c: ConversationSms) => c.c.startsWith(PREFIXE_NOUVELLE);

export type Noms = ReadonlyMap<string, string>;

/** Contacts dont le nom ou le numéro contient la saisie, pour proposer un destinataire. */
export function chercherContacts(noms: Noms, saisie: string, limite = 6): { adresse: string; nom: string }[] {
  const sansAccent = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const texte = sansAccent(saisie.trim());
  const chiffres = saisie.replace(/[\s().+-]/g, "");
  if (!texte) return [];
  const trouves: { adresse: string; nom: string }[] = [];
  for (const [adresse, nom] of noms) {
    if (sansAccent(nom).includes(texte) || (chiffres.length >= 3 && /^\d+$/.test(chiffres) && adresse.replace(/\D/g, "").includes(chiffres))) {
      trouves.push({ adresse, nom });
      if (trouves.length >= limite) break;
    }
  }
  return trouves;
}

/** Nom du contact si le téléphone le connaît, numéro mis en forme sinon. */
export const nomAdresse = (adresse: string, noms: Noms) => noms.get(normaliser(adresse)) ?? formaterAdresse(adresse);
export const nomConversation = (adresses: string[], noms: Noms) => adresses.map((a) => nomAdresse(a, noms)).join(", ") || "Inconnu";

/** Vignette d'une conversation : seulement pour un correspondant unique, un groupe n'a pas de photo. */
export const photoAdresses = (adresses: string[], photos: Photos): string | undefined =>
  adresses.length === 1 ? photos.get(normaliser(adresses[0]!)) : undefined;

/** Initiale du nom d'un contact ; rien quand le « nom » n'est qu'un numéro (l'avatar garde alors son pictogramme). */
export function initiale(nom: string): string | null {
  const premier = nom.trim().normalize("NFD").replace(/[̀-ͯ]/g, "").charAt(0);
  return /\p{L}/u.test(premier) ? premier.toLocaleUpperCase("fr") : null;
}

// --- Lecture ---------------------------------------------------------------------------

/** Les blocs d'un mois : un seul, ou plusieurs quand Finday a dû couper (`-2`, `-3`…). */
export interface GroupeMois {
  /** AAAAMM. */
  mois: string;
  blocs: MetaBlocFinday[];
}

const MOTIF_MOIS = /^(\d{6})(?:-(\d+))?$/;

function grouperParMois(metas: { mois: string; meta: MetaBlocFinday }[]): GroupeMois[] {
  const groupes = new Map<string, MetaBlocFinday[]>();
  for (const { mois, meta } of metas) groupes.set(mois, [...(groupes.get(mois) ?? []), meta]);
  return [...groupes.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([mois, blocs]) => ({ mois, blocs }));
}

/** « Janvier 2026 » à partir de AAAAMM. */
export function libelleMois(mois: string): string {
  const texte = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date(Number(mois.slice(0, 4)), Number(mois.slice(4)) - 1, 1));
  return texte.charAt(0).toUpperCase() + texte.slice(1);
}

/**
 * Accès aux données de Finday pour ce navigateur. Les blocs déchiffrés sont
 * gardés en mémoire (jamais sur le disque) et ne sont retéléchargés que si
 * leur date de mise à jour a changé : sans cela, un rafraîchissement
 * périodique referait tout le trajet à chaque fois.
 */
export class DepotFinday {
  private readonly cle: Promise<Uint8Array>;
  private readonly cache = new Map<string, { majLe: number; valeur: unknown }>();
  private signatureContacts = "";
  private noms: Noms = new Map();
  private signaturePhotos = "";
  private vignettes: Photos = new Map();

  constructor(identite: IdentitePrivee) {
    this.cle = cleSync(identite);
  }

  /** Liste des blocs d'un type, sans leur contenu. */
  async lister(type: TypeSyncFinday): Promise<MetaBlocFinday[]> {
    return (await api.finday.blocs(type, 0)).blocs;
  }

  /** Bloc déchiffré, ou null s'il n'existe plus. `majLe` (connu par la liste) évite un téléchargement inutile. */
  async lire<T>(type: TypeSyncFinday, bloc: string, majLe?: number): Promise<T | null> {
    const nom = `${type}/${bloc}`;
    const garde = this.cache.get(nom);
    if (garde && majLe !== undefined && garde.majLe === majLe) return garde.valeur as T;
    let reponse: { donnees: string; majLe: number };
    try {
      reponse = await api.finday.bloc(type, bloc);
    } catch (e) {
      if (e instanceof ErreurApi && e.statut === 404) {
        this.cache.delete(nom);
        return null;
      }
      throw e;
    }
    const valeur = await ouvrirBloc<T>(await this.cle, type, bloc, reponse.donnees);
    this.cache.set(nom, { majLe: reponse.majLe, valeur });
    return valeur;
  }

  /** Conversations SMS, la plus récente d'abord ; vide tant que le téléphone n'a rien synchronisé. */
  async conversations(): Promise<ConversationSms[]> {
    const index = (await this.lister("sms")).find((b) => b.bloc === "index");
    if (!index) return [];
    const bloc = await this.lire<BlocIndex>("sms", "index", index.majLe);
    return bloc ? [...bloc.conversations].sort((a, b) => b.d - a.d) : [];
  }

  /** Noms des contacts par adresse normalisée. Un échec de lecture n'empêche pas d'afficher les numéros. */
  async contacts(): Promise<Noms> {
    const metas = (await this.lister("contacts")).sort((a, b) => a.bloc.localeCompare(b.bloc, "fr", { numeric: true }));
    const signature = metas.map((m) => `${m.bloc}:${m.majLe}`).join("|");
    if (signature === this.signatureContacts) return this.noms;
    const blocs = await Promise.all(metas.map((m) => this.lire<BlocContacts>("contacts", m.bloc, m.majLe)));
    const noms = new Map<string, string>();
    for (const bloc of blocs) {
      for (const contact of bloc?.contacts ?? []) {
        for (const tel of contact.t) if (!noms.has(normaliser(tel))) noms.set(normaliser(tel), contact.n);
      }
    }
    this.signatureContacts = signature;
    this.noms = noms;
    return noms;
  }

  /**
   * Vignettes des contacts. Le contenu vient d'un bloc déchiffré mais reste une
   * donnée externe : seul du base64 est accepté dans l'URL, jamais autre chose.
   */
  async photos(): Promise<Photos> {
    const metas = (await this.lister("photos")).sort((a, b) => a.bloc.localeCompare(b.bloc, "fr", { numeric: true }));
    const signature = metas.map((m) => `${m.bloc}:${m.majLe}`).join("|");
    if (signature === this.signaturePhotos) return this.vignettes;
    const blocs = await Promise.all(metas.map((m) => this.lire<BlocPhotos>("photos", m.bloc, m.majLe)));
    const vignettes = new Map<string, string>();
    for (const bloc of blocs) {
      for (const photo of bloc?.photos ?? []) {
        if (typeof photo.j !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(photo.j)) continue;
        const url = `data:image/jpeg;base64,${photo.j}`;
        for (const tel of photo.t) if (!vignettes.has(normaliser(tel))) vignettes.set(normaliser(tel), url);
      }
    }
    this.signaturePhotos = signature;
    this.vignettes = vignettes;
    return vignettes;
  }

  /** SIM du téléphone ; liste vide tant qu'il ne les a pas publiées (ancienne version de Finday). */
  async sims(): Promise<SimFinday[]> {
    const meta = (await this.lister("appareil")).find((b) => b.bloc === "sim");
    if (!meta) return [];
    const bloc = await this.lire<BlocSims>("appareil", "sim", meta.majLe);
    return [...(bloc?.sims ?? [])].filter((s) => Number.isInteger(s.e) && s.e >= 1 && s.e <= 4).sort((a, b) => a.e - b.e);
  }

  /** Mois disponibles d'une conversation, du plus récent au plus ancien. */
  async moisConversation(c: string): Promise<GroupeMois[]> {
    const metas: { mois: string; meta: MetaBlocFinday }[] = [];
    for (const meta of await this.lister("sms")) {
      if (!meta.bloc.startsWith(`${c}-`)) continue;
      const m = MOTIF_MOIS.exec(meta.bloc.slice(c.length + 1));
      if (m) metas.push({ mois: m[1]!, meta });
    }
    return grouperParMois(metas);
  }

  /** Messages d'un mois, du plus ancien au plus récent. */
  async messagesDuMois(groupe: GroupeMois): Promise<MessageSms[]> {
    const blocs = await Promise.all(groupe.blocs.map((m) => this.lire<BlocMessages>("sms", m.bloc, m.majLe)));
    return blocs.flatMap((b) => b?.messages ?? []).sort((a, b) => a.d - b.d);
  }

  /** Mois d'appels disponibles, du plus récent au plus ancien. */
  async moisAppels(): Promise<GroupeMois[]> {
    const metas: { mois: string; meta: MetaBlocFinday }[] = [];
    for (const meta of await this.lister("appels")) {
      const m = MOTIF_MOIS.exec(meta.bloc);
      if (m) metas.push({ mois: m[1]!, meta });
    }
    return grouperParMois(metas);
  }

  /** Appels d'un mois, du plus récent au plus ancien. */
  async appelsDuMois(groupe: GroupeMois): Promise<AppelFinday[]> {
    const blocs = await Promise.all(groupe.blocs.map((m) => this.lire<BlocAppels>("appels", m.bloc, m.majLe)));
    return blocs.flatMap((b) => b?.appels ?? []).sort((a, b) => b.d - a.d);
  }

  /** Date de la synchronisation la plus récente (tous types de blocs), ou null si le téléphone n'a rien envoyé. */
  async derniereSynchronisation(): Promise<number | null> {
    const { blocs } = await api.finday.blocs(undefined, 0);
    return blocs.reduce<number | null>((max, b) => (max === null || b.majLe > max ? b.majLe : max), null);
  }

  /**
   * Confie un SMS au téléphone : la commande part chiffrée, c'est lui qui
   * l'envoie. `sim` : emplacement de la SIM voulue (§4) ; sans lui, SIM par défaut.
   */
  async envoyer(adresses: string[], texte: string, sim?: number): Promise<{ id: string; creeLe: number }> {
    const id = crypto.randomUUID();
    const creeLe = Date.now();
    const contenu = { v: 1, type: "sms", a: adresses, t: texte, d: Date.now(), ...(sim ? { sim } : {}) };
    const donnees = await chiffrerCommande(await this.cle, id, contenu);
    await api.finday.creerCommande(id, donnees);
    return { id, creeLe };
  }
}

// --- Suivi d'une commande (§4) ------------------------------------------------------

export type ResultatCommande = "attente" | "faite" | "echec" | "expiree" | "injoignable";

export const INTERVALLE_SUIVI = 3000;
/** Au bout de ce délai en attente, on prévient que le téléphone tarde, avant de le dire injoignable. */
export const DELAI_LENT = 30 * 1000;
/** Passé ce délai sans réponse du téléphone, on le dit injoignable. */
export const DELAI_SUIVI = 2 * 60 * 1000;

/**
 * Interroge l'état de la commande toutes les 3 s pendant 2 min au plus.
 * `surEtat` est appelé à chaque changement ; la promesse rend l'état final.
 * Une coupure réseau passagère ne met pas fin au suivi.
 */
export async function suivreCommande(id: string, surEtat: (etat: ResultatCommande) => void, signal: AbortSignal): Promise<ResultatCommande> {
  const fin = Date.now() + DELAI_SUIVI;
  while (!signal.aborted) {
    await new Promise<void>((resolu) => {
      const minuterie = setTimeout(resolu, INTERVALLE_SUIVI);
      signal.addEventListener("abort", () => (clearTimeout(minuterie), resolu()), { once: true });
    });
    if (signal.aborted) break;
    try {
      const { etat } = await api.finday.commande(id);
      if (etat !== "attente") {
        surEtat(etat);
        return etat;
      }
    } catch (e) {
      // Commande introuvable : elle a été purgée, le téléphone ne l'exécutera plus.
      if (e instanceof ErreurApi && e.statut === 404) {
        surEtat("injoignable");
        return "injoignable";
      }
    }
    if (Date.now() >= fin) {
      surEtat("injoignable");
      return "injoignable";
    }
  }
  return "attente";
}

export const messageFinday = (e: unknown): string =>
  e instanceof ErreurFinday || e instanceof ErreurApi ? e.message : "Chargement impossible. Réessayez dans un instant.";

export const estSyncCoupee = (e: unknown) => e instanceof ErreurApi && e.code === "finday_sync_coupee";
