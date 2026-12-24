import { deriver, type IdentitePrivee } from "@unichat/chiffrement";
import { FERMETURE_SESSION, type MessageServeur, type MetaBlocFinday, type MotifEchecFinday, type TypeSyncFinday } from "@unichat/shared";
import { z } from "zod";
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
  /** Épinglée : date d'épinglage (§15). Les champs suivants sont absents d'un ancien Finday. */
  ep?: number;
  /** Archivée. */
  ar?: boolean;
  /** Indésirable. */
  sp?: boolean;
  /** Sourdine active. */
  mu?: boolean;
  /** Au moins un correspondant bloqué. */
  bl?: boolean;
  /** Sens du dernier message, mêmes valeurs que MessageSms.b ; absent d'un ancien Finday. */
  b?: "r" | "e" | "a" | "x";
  /** Accusé du dernier message s'il est envoyé : r remis, x non remis. */
  st?: "r" | "x";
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
  /** MMS : nombre d'images publiées dans `pieces` (§16) ; absent d'un ancien Finday. */
  pj?: number;
  /** MMS : pièces restées sur le téléphone (autre type, trop lourdes, trop anciennes). */
  pa?: number;
}

/**
 * Image d'un MMS (bloc `pieces/<id>-<rang>`, §16). Donnée externe même une fois
 * déchiffrée : la forme est vérifiée avant d'en faire une URL d'image.
 */
const schemaPiece = z.object({
  v: z.literal(1),
  id: z.string().regex(/^m\d+$/),
  r: z.number().int().min(0).max(99),
  l: z.number().int().min(1).max(4096),
  h: z.number().int().min(1).max(4096),
  // 100 Kio de JPEG au plus selon le contrat, soit environ 137 000 caractères en base64 : marge comprise.
  j: z.string().max(200_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});

/** Image d'un MMS prête à afficher. */
export interface ImageMms {
  url: string;
  largeur: number;
  hauteur: number;
}

/** SMS programmé sur le téléphone, encore à envoyer (bloc `sms/programmes`, §16). */
export interface ProgrammeFinday {
  id: string;
  a: string[];
  t: string;
  /** Date d'envoi prévue. */
  q: number;
  sim?: number;
  /** Conversation de l'index, si elle existe déjà. */
  c?: string;
}

const schemaProgrammes = z.object({
  v: z.literal(1),
  programmes: z.array(
    z.object({
      id: z.string().min(1).max(64),
      a: z.array(z.string().min(1).max(64)).min(1).max(10),
      t: z.string().max(1600),
      q: z.number().int().nonnegative(),
      sim: z.number().int().min(1).max(4).optional(),
      c: z.string().max(64).optional(),
    }),
  ),
});

/** Bornes d'une programmation (§16) : dans le futur, à un an au plus. */
export const PROGRAMMATION_MAX = 365 * 24 * 60 * 60 * 1000;

/** Raison de refuser une date de programmation, ou null si elle convient. */
export function erreurProgrammation(q: number, maintenant = Date.now()): string | null {
  if (!Number.isFinite(q)) return "Choisissez une date et une heure.";
  if (q <= maintenant + 60_000) return "Choisissez un moment dans le futur (au moins une minute).";
  if (q > maintenant + PROGRAMMATION_MAX) return "La programmation est limitée à un an.";
  return null;
}

/** Valeur d'un champ « datetime-local » (heure locale du navigateur) pour une date. */
export function versChampDate(le: number): string {
  const d = new Date(le);
  const deux = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}T${deux(d.getHours())}:${deux(d.getMinutes())}`;
}

/** Date d'un champ « datetime-local » ; NaN s'il est vide ou illisible. */
export const depuisChampDate = (valeur: string): number => (valeur ? new Date(valeur).getTime() : Number.NaN);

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
interface BlocCapacites {
  actions?: unknown;
  sms?: unknown;
  telephone?: unknown;
}

/** Ce que le téléphone sait faire à la demande du web (bloc `appareil/capacites`, §15). */
export interface CapacitesFinday {
  actions: ReadonlySet<string>;
  /** Finday est l'application SMS par défaut : sans ce rôle, Android interdit de marquer lu et de supprimer. */
  sms: boolean;
  /** Finday est l'application Téléphone par défaut : sans ce rôle, le journal d'appels ne peut pas être modifié. */
  telephone: boolean;
}

/** Actions à distance du contrat (§15), en plus de l'envoi de SMS. */
export type ActionFinday =
  | { type: "lu" | "epingler" | "archiver" | "sourdine" | "indesirable" | "bloquer"; c: string; val: boolean }
  | { type: "supprimer"; c: string }
  | { type: "supprimer_messages"; c: string; ids: string[] }
  | { type: "appeler"; n: string; sim?: number }
  | { type: "supprimer_appels"; ids: string[] }
  | { type: "programmer"; a: string[]; t: string; q: number; sim?: number }
  | { type: "modifier_programme"; id: string; t: string; q: number }
  | { type: "annuler_programme" | "envoyer_programme"; id: string };

export type TypeActionFinday = ActionFinday["type"];

/** Rôle par défaut sans lequel Android refuse l'action au téléphone. */
export const ROLE_ACTION: Partial<Record<TypeActionFinday, "sms" | "telephone">> = {
  lu: "sms",
  supprimer: "sms",
  supprimer_messages: "sms",
  supprimer_appels: "telephone",
};

export const RAISON_ROLE = {
  sms: "Finday n'est pas l'application SMS par défaut du téléphone.",
  telephone: "Finday n'est pas l'application Téléphone par défaut du téléphone.",
} as const;

/**
 * Disponibilité d'une action : absente (le téléphone ne la connaît pas, ou ancien
 * Finday sans bloc de capacités), possible, ou empêchée par un rôle manquant.
 */
export function disponibilite(capacites: CapacitesFinday | null | undefined, type: TypeActionFinday): "absente" | "possible" | { raison: string } {
  if (!capacites || !capacites.actions.has(type)) return "absente";
  const role = ROLE_ACTION[type];
  if (role && !capacites[role]) return { raison: RAISON_ROLE[role] };
  return "possible";
}

/** Phrase à montrer pour un échec rapporté par le téléphone. */
export function phraseEchec(type: TypeActionFinday | "sms", motif: MotifEchecFinday | undefined): string {
  switch (motif) {
    case "role":
      return ROLE_ACTION[type as TypeActionFinday] === "telephone" || type === "appeler" ? RAISON_ROLE.telephone : RAISON_ROLE.sms;
    case "permission":
      return "Finday n'a pas l'autorisation Android nécessaire sur le téléphone.";
    case "introuvable":
      return "Cet élément n'existe plus sur le téléphone.";
    case "sim":
      return "La SIM choisie n'est plus dans le téléphone.";
    case "refusee":
      return "Le téléphone n'a pas compris cette action : mettez Finday à jour.";
    case "envoi":
      return "Android a refusé l'opération sur le téléphone.";
    default:
      return "Le téléphone n'a pas pu effectuer cette action.";
  }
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
export const nouvelleConversation = (adresses: string | string[]): ConversationSms => {
  const a = typeof adresses === "string" ? [adresses] : adresses;
  return { c: PREFIXE_NOUVELLE + a.join(","), a, d: Date.now(), p: "", n: 0 };
};
/** Même liste de correspondants, quel que soit l'ordre : sert à retrouver une conversation existante. */
export const memesAdresses = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join(",") === [...b].sort().join(",");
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
/** Ce qui a changé : des types de blocs, ou l'affichage local (action en cours ou annulée). */
export type Changement = ReadonlySet<TypeSyncFinday | "local">;

/** Message trouvé par la recherche, avec de quoi ouvrir sa conversation sur le bon mois. */
export interface ResultatRecherche {
  c: string;
  /** AAAAMM du bloc qui contient le message. */
  mois: string;
  message: MessageSms;
}

/** Message à montrer à l'ouverture d'une conversation (résultat de recherche). */
export interface CibleMessage {
  id: string;
  mois: string;
}

/** Bloc de messages d'une conversation : `<c>-<AAAAMM>`, éventuellement suivi de `-2`, `-3`… */
const MOTIF_BLOC_MESSAGES = /^([0-9a-f]{16})-(\d{6})(?:-\d+)?$/;

export const sansAccents = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Effet d'une action affiché avant que le téléphone ne l'ait appliqué (§15). */
interface Surcouche {
  id: string;
  c?: string;
  champs?: Partial<Pick<ConversationSms, "ep" | "ar" | "sp" | "mu" | "bl" | "n">>;
  supprimee?: boolean;
  messages?: ReadonlySet<string>;
  appels?: ReadonlySet<string>;
  /** SMS programmé annulé ou envoyé : retiré de la liste. */
  programmeMasque?: string;
  programmeModifie?: Pick<ProgrammeFinday, "id" | "t" | "q">;
  /** SMS programmé depuis ce navigateur, en attendant que le téléphone le publie. */
  programmeAjoute?: ProgrammeFinday;
  /** Au-delà, l'index du téléphone fait foi ; null tant que la commande n'a pas de réponse. */
  expire: number | null;
}

/** Après une réussite, le temps que la passe du téléphone remplace l'effet affiché. */
const DUREE_SURCOUCHE = 90_000;
const INTERVALLE_PING = 25_000;
/** Au retour de l'onglet ou du réseau, un maintien sans réponse dans ce délai signe une connexion morte. */
const DELAI_SONDE = 5_000;
/** Avis rapprochés (une passe dépose l'index puis un bloc de messages) : une seule relecture. */
const REGROUPEMENT_AVIS = 300;
/** Résultats de commande gardés : un avis arrivé avant que le suivi ne s'abonne n'est pas perdu. */
const DUREE_RESULTATS = 2 * 60_000;

export class DepotFinday {
  private readonly cle: Promise<Uint8Array>;
  private readonly cache = new Map<string, { majLe: number; valeur: unknown }>();
  private signatureContacts = "";
  private noms: Noms = new Map();
  private signaturePhotos = "";
  private vignettes: Photos = new Map();
  private readonly ecouteurs = new Set<(c: Changement) => void>();
  private readonly ecouteursCommandes = new Map<string, Set<(etat: "faite" | "echec", motif?: MotifEchecFinday) => void>>();
  private readonly ecouteursConnexion = new Set<(connecte: boolean) => void>();
  private surcouches: Surcouche[] = [];
  private ws: WebSocket | null = null;
  private arrete = true;
  private tentative = 0;
  private minuteriePing: ReturnType<typeof setInterval> | undefined;
  private minuterieReconnexion: ReturnType<typeof setTimeout> | undefined;
  private minuterieAvis: ReturnType<typeof setTimeout> | undefined;
  private minuterieSonde: ReturnType<typeof setTimeout> | undefined;
  /** Dernière trame reçue (réponse au maintien comprise), en ms depuis le chargement de la page. */
  private dernierSigne = 0;
  /** Le serveur a fermé la session : ni reconnexion ni sonde, la page le dira par ses appels à l'API. */
  private sessionFermee = false;
  private readonly resultatsRecents = new Map<string, { etat: "faite" | "echec"; motif?: MotifEchecFinday; le: number }>();
  private typesEnAttente = new Set<TypeSyncFinday | "local">();
  /** Connexion temps réel ouverte : la relecture de secours peut s'espacer. */
  connecte = false;

  constructor(identite: IdentitePrivee) {
    this.cle = cleSync(identite);
  }

  // --- Avis temps réel (§15) -----------------------------------------------------------

  /** Ouvre la connexion « Finday seul » : le serveur y signale chaque bloc déposé et chaque résultat de commande. */
  demarrer(): void {
    if (!this.arrete) return;
    this.arrete = false;
    this.sessionFermee = false;
    document.addEventListener("visibilitychange", this.surRetour);
    window.addEventListener("online", this.surRetour);
    window.addEventListener("pageshow", this.surRetour);
    this.connecter();
  }

  arreter(): void {
    this.arrete = true;
    document.removeEventListener("visibilitychange", this.surRetour);
    window.removeEventListener("online", this.surRetour);
    window.removeEventListener("pageshow", this.surRetour);
    clearTimeout(this.minuterieReconnexion);
    clearInterval(this.minuteriePing);
    // Remises à undefined : signaler() et surRetour() s'en servent pour savoir si une attente court.
    // Laissée définie, la minuterie des avis bloquait toute relecture après un arrêt puis une reprise.
    clearTimeout(this.minuterieAvis);
    this.minuterieAvis = undefined;
    this.typesEnAttente = new Set();
    clearTimeout(this.minuterieSonde);
    this.minuterieSonde = undefined;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.majConnexion(false);
  }

  /**
   * Onglet revenu au premier plan, réseau retrouvé, page restaurée : une mise en
   * veille ou un changement de réseau laisse souvent une connexion à demi fermée,
   * que le navigateur ne signale qu'au bout de plusieurs minutes. Sans connexion,
   * on rouvre tout de suite au lieu d'attendre la fin du délai croissant ; avec
   * une connexion, un maintien doit recevoir sa réponse sous peu.
   */
  private surRetour = () => {
    if (this.arrete || this.sessionFermee || document.hidden) return;
    const ws = this.ws;
    if (!ws) {
      clearTimeout(this.minuterieReconnexion);
      this.tentative = 0;
      this.connecter();
      return;
    }
    if (ws.readyState !== WebSocket.OPEN || this.minuterieSonde !== undefined) return;
    const envoi = performance.now();
    ws.send('{"t":"ping"}');
    this.minuterieSonde = setTimeout(() => {
      this.minuterieSonde = undefined;
      if (this.ws === ws && this.dernierSigne < envoi) this.abandonner(ws);
    }, DELAI_SONDE);
  };

  /** Connexion tenue pour morte : elle est lâchée sans attendre son « close », qui peut tarder des minutes. */
  private abandonner(ws: WebSocket): void {
    if (this.ws !== ws) return;
    try {
      ws.close();
    } catch {
      // Déjà fermée.
    }
    this.perdue(ws, 1006);
  }

  /** Abonnement aux changements ; rend la fonction de désabonnement. */
  ecouter(rappel: (c: Changement) => void): () => void {
    this.ecouteurs.add(rappel);
    return () => this.ecouteurs.delete(rappel);
  }

  ecouterConnexion(rappel: (connecte: boolean) => void): () => void {
    this.ecouteursConnexion.add(rappel);
    return () => this.ecouteursConnexion.delete(rappel);
  }

  /** Résultat d'une commande dès que le téléphone l'a rapporté, même s'il est arrivé juste avant l'abonnement. */
  ecouterCommande(id: string, rappel: (etat: "faite" | "echec", motif?: MotifEchecFinday) => void): () => void {
    const connu = this.resultatsRecents.get(id);
    if (connu) queueMicrotask(() => rappel(connu.etat, connu.motif));
    const liste = this.ecouteursCommandes.get(id) ?? new Set();
    liste.add(rappel);
    this.ecouteursCommandes.set(id, liste);
    return () => {
      liste.delete(rappel);
      if (liste.size === 0) this.ecouteursCommandes.delete(id);
    };
  }

  private connecter(): void {
    // Une connexion déjà ouverte ou en cours d'ouverture : une seconde resterait orpheline.
    if (this.arrete || (this.ws && this.ws.readyState <= WebSocket.OPEN)) return;
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/temps-reel?finday=1`);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.tentative = 0;
      this.dernierSigne = performance.now();
      this.majConnexion(true);
      clearInterval(this.minuteriePing);
      let pingLe = 0;
      this.minuteriePing = setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN) return;
        // Aucune trame depuis le maintien précédent, pas même sa réponse : la connexion est morte
        // sans que le navigateur l'ait vu. Mesuré d'un maintien à l'autre, et non sur une durée fixe :
        // un onglet en arrière-plan espace ses minuteries jusqu'à une minute.
        if (pingLe > 0 && this.dernierSigne < pingLe) {
          this.abandonner(ws);
          return;
        }
        pingLe = performance.now();
        ws.send('{"t":"ping"}');
      }, INTERVALLE_PING);
      // Des avis ont pu être perdus pendant la coupure : tout est relu une fois.
      this.signaler(["sms", "appels", "contacts", "photos", "appareil"]);
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.dernierSigne = performance.now();
      let m: MessageServeur;
      try {
        m = JSON.parse(String(e.data)) as MessageServeur;
      } catch {
        return;
      }
      this.recevoir(m);
    };
    ws.onclose = (e) => this.perdue(ws, e.code);
  }

  /** Connexion fermée ou abandonnée : on la rouvre avec un délai croissant, sauf session fermée. */
  private perdue(ws: WebSocket, code: number): void {
    if (this.ws !== ws) return;
    this.ws = null;
    clearInterval(this.minuteriePing);
    clearTimeout(this.minuterieSonde);
    this.minuterieSonde = undefined;
    this.majConnexion(false);
    // Session fermée : les appels de l'API le diront à la page, inutile d'insister.
    if (code === FERMETURE_SESSION) this.sessionFermee = true;
    if (this.arrete || this.sessionFermee) return;
    const delai = Math.min(30_000, 1000 * 2 ** this.tentative) + Math.random() * 500;
    this.tentative += 1;
    clearTimeout(this.minuterieReconnexion);
    this.minuterieReconnexion = setTimeout(() => this.connecter(), delai);
  }

  private recevoir(m: MessageServeur): void {
    if (m.t === "finday_bloc") {
      if (m.type === null) {
        this.cache.clear();
        this.signaler(["sms", "appels", "contacts", "photos", "appareil"]);
        return;
      }
      if (m.majLe === null) this.cache.delete(`${m.type}/${m.bloc}`);
      // Une image redéposée ou retirée : la copie gardée pour la session n'est plus la bonne.
      if (m.type === "pieces" && m.bloc) this.images.delete(m.bloc);
      this.signaler([m.type as TypeSyncFinday]);
    } else if (m.t === "finday_commande") {
      const motif = m.motif as MotifEchecFinday | undefined;
      const maintenant = Date.now();
      for (const [id, r] of this.resultatsRecents) if (maintenant - r.le > DUREE_RESULTATS) this.resultatsRecents.delete(id);
      this.resultatsRecents.set(m.id, { etat: m.etat, ...(motif ? { motif } : {}), le: maintenant });
      for (const rappel of [...(this.ecouteursCommandes.get(m.id) ?? [])]) rappel(m.etat, motif);
    }
  }

  private majConnexion(connecte: boolean): void {
    if (this.connecte === connecte) return;
    this.connecte = connecte;
    for (const rappel of [...this.ecouteursConnexion]) rappel(connecte);
  }

  /** Regroupe les avis : une passe du téléphone en produit plusieurs à la suite. */
  private signaler(types: (TypeSyncFinday | "local")[]): void {
    for (const t of types) this.typesEnAttente.add(t);
    if (this.minuterieAvis !== undefined) return;
    this.minuterieAvis = setTimeout(() => {
      this.minuterieAvis = undefined;
      const lot: Changement = this.typesEnAttente;
      this.typesEnAttente = new Set();
      for (const rappel of [...this.ecouteurs]) rappel(lot);
    }, REGROUPEMENT_AVIS);
  }

  // --- Effets affichés avant confirmation ----------------------------------------------

  private surcouchesActives(): Surcouche[] {
    const maintenant = Date.now();
    this.surcouches = this.surcouches.filter((s) => s.expire === null || s.expire > maintenant);
    return this.surcouches;
  }

  private appliquerIndex(liste: ConversationSms[]): ConversationSms[] {
    const surcouches = this.surcouchesActives();
    if (surcouches.length === 0) return liste;
    const supprimees = new Set<string>();
    const champs = new Map<string, Partial<ConversationSms>>();
    for (const s of surcouches) {
      if (!s.c) continue;
      if (s.supprimee) supprimees.add(s.c);
      if (s.champs) champs.set(s.c, { ...champs.get(s.c), ...s.champs });
    }
    return liste.filter((c) => !supprimees.has(c.c)).map((c) => (champs.has(c.c) ? { ...c, ...champs.get(c.c) } : c));
  }

  private masques(genre: "messages" | "appels"): Set<string> {
    const ids = new Set<string>();
    for (const s of this.surcouchesActives()) for (const id of s[genre] ?? []) ids.add(id);
    return ids;
  }

  /**
   * Envoie une action au téléphone (§15) et en affiche l'effet aussitôt. L'effet
   * est retiré si la commande échoue ou reste sans réponse ; réussie, il reste le
   * temps que la passe du téléphone publie l'état réel.
   */
  async agir(action: ActionFinday, conversation?: ConversationSms): Promise<{ id: string; creeLe: number }> {
    const surcouche = this.effet(action, conversation);
    const { id, creeLe } = await this.commander(action);
    if (surcouche) {
      if (surcouche.programmeAjoute) surcouche.programmeAjoute = { ...surcouche.programmeAjoute, id: `attente:${id}` };
      this.surcouches.push({ ...surcouche, id });
      this.signaler(["local"]);
    }
    return { id, creeLe };
  }

  /** Clôt l'effet affiché d'une action : retiré sur échec, gardé un temps sur réussite. */
  conclure(id: string, etat: ResultatCommande): void {
    const s = this.surcouches.find((x) => x.id === id);
    if (!s) return;
    if (etat === "faite") s.expire = Date.now() + DUREE_SURCOUCHE;
    else this.surcouches = this.surcouches.filter((x) => x.id !== id);
    this.signaler(["local"]);
  }

  private effet(action: ActionFinday, conversation?: ConversationSms): Omit<Surcouche, "id"> | null {
    const base = { expire: null };
    switch (action.type) {
      case "lu":
        return { ...base, c: action.c, champs: { n: action.val ? 0 : Math.max(1, conversation?.n ?? 0) } };
      case "epingler":
        return { ...base, c: action.c, champs: { ep: action.val ? Date.now() : undefined } };
      case "archiver":
        return { ...base, c: action.c, champs: { ar: action.val } };
      case "sourdine":
        return { ...base, c: action.c, champs: { mu: action.val } };
      case "indesirable":
        return { ...base, c: action.c, champs: { sp: action.val } };
      case "bloquer":
        return { ...base, c: action.c, champs: { bl: action.val } };
      case "supprimer":
        return { ...base, c: action.c, supprimee: true };
      case "supprimer_messages":
        return { ...base, messages: new Set(action.ids) };
      case "supprimer_appels":
        return { ...base, appels: new Set(action.ids) };
      case "appeler":
        return null;
      case "programmer":
        return {
          ...base,
          programmeAjoute: { id: "attente", a: action.a, t: action.t, q: action.q, ...(action.sim ? { sim: action.sim } : {}), ...(conversation && !estNouvelleConversation(conversation) ? { c: conversation.c } : {}) },
        };
      case "modifier_programme":
        return { ...base, programmeModifie: { id: action.id, t: action.t, q: action.q } };
      case "annuler_programme":
      case "envoyer_programme":
        return { ...base, programmeMasque: action.id };
    }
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
    // Épinglées d'abord, la plus récemment épinglée en tête (§15), puis par dernier message.
    return bloc ? this.appliquerIndex(bloc.conversations).sort((a, b) => (b.ep ?? 0) - (a.ep ?? 0) || b.d - a.d) : [];
  }

  /** Capacités publiées par le téléphone ; null pour un ancien Finday (envoi de SMS seulement). */
  async capacites(): Promise<CapacitesFinday | null> {
    const meta = (await this.lister("appareil")).find((b) => b.bloc === "capacites");
    if (!meta) return null;
    const bloc = await this.lire<BlocCapacites>("appareil", "capacites", meta.majLe);
    if (!bloc) return null;
    const actions = Array.isArray(bloc.actions) ? bloc.actions.filter((a): a is string => typeof a === "string") : [];
    return { actions: new Set(actions), sms: bloc.sms === true, telephone: bloc.telephone === true };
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

  /**
   * SMS programmés encore à envoyer, du plus proche au plus lointain, avec les
   * effets des actions en cours. Vide pour un ancien Finday qui ne publie pas le bloc.
   */
  async programmes(): Promise<ProgrammeFinday[]> {
    const meta = (await this.lister("sms")).find((b) => b.bloc === "programmes");
    const brut = meta ? await this.lire<unknown>("sms", "programmes", meta.majLe) : null;
    const lu = brut ? schemaProgrammes.safeParse(brut) : null;
    let liste: ProgrammeFinday[] = lu?.success ? lu.data.programmes.map((p) => ({ ...p, a: p.a.map(normaliser) })) : [];
    for (const s of this.surcouchesActives()) {
      if (s.programmeMasque) liste = liste.filter((p) => p.id !== s.programmeMasque);
      if (s.programmeModifie) {
        const m = s.programmeModifie;
        liste = liste.map((p) => (p.id === m.id ? { ...p, t: m.t, q: m.q } : p));
      }
    }
    for (const s of this.surcouchesActives()) {
      const ajout = s.programmeAjoute;
      // Le téléphone l'a publié : sa version fait foi, la copie locale s'efface.
      if (ajout && !liste.some((p) => p.t === ajout.t && p.q === ajout.q && memesAdresses(p.a, ajout.a))) liste.push(ajout);
    }
    return liste.sort((a, b) => a.q - b.q);
  }

  private readonly images = new Map<string, Promise<ImageMms | null>>();

  /**
   * Image d'un MMS, lue à la demande quand sa bulle s'affiche et gardée pour la
   * session. Null si le bloc n'existe pas ou n'a pas la forme attendue.
   */
  image(id: string, rang: number): Promise<ImageMms | null> {
    const nom = `${id}-${rang}`;
    const garde = this.images.get(nom);
    if (garde) return garde;
    const promesse = this.lire<unknown>("pieces", nom).then((brut) => {
      const p = brut ? schemaPiece.safeParse(brut) : null;
      if (!p?.success || p.data.id !== id || p.data.r !== rang) return null;
      return { url: `data:image/jpeg;base64,${p.data.j}`, largeur: p.data.l, hauteur: p.data.h };
    });
    // Un échec réseau ne reste pas en cache : la bulle suivante réessaiera.
    promesse.catch(() => this.images.delete(nom));
    this.images.set(nom, promesse);
    return promesse;
  }

  /**
   * Recherche dans le texte de tous les messages synchronisés. Les blocs sont
   * lus à la demande, quatre à la fois, puis gardés en mémoire : une seconde
   * recherche ne retélécharge que ce qui a changé. `progression` reçoit la part
   * déjà lue (0 à 1).
   */
  async chercherMessages(saisie: string, progression: (part: number) => void, signal: AbortSignal): Promise<ResultatRecherche[]> {
    const texte = sansAccents(saisie.trim());
    if (!texte) return [];
    const metas = (await this.lister("sms")).filter((m) => MOTIF_BLOC_MESSAGES.test(m.bloc));
    const masques = this.masques("messages");
    const trouves: ResultatRecherche[] = [];
    let faits = 0;
    progression(0);
    const file = [...metas];
    const travailleur = async () => {
      for (let meta = file.shift(); meta && !signal.aborted; meta = file.shift()) {
        const bloc = await this.lire<BlocMessages>("sms", meta.bloc, meta.majLe);
        const [, c, mois] = MOTIF_BLOC_MESSAGES.exec(meta.bloc)!;
        for (const m of bloc?.messages ?? []) {
          if (!masques.has(m.id) && m.t && sansAccents(m.t).includes(texte)) trouves.push({ c: c!, mois: mois!, message: m });
        }
        faits += 1;
        progression(faits / metas.length);
      }
    };
    await Promise.all([travailleur(), travailleur(), travailleur(), travailleur()]);
    return trouves.sort((a, b) => b.message.d - a.message.d);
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
    const masques = this.masques("messages");
    return blocs
      .flatMap((b) => b?.messages ?? [])
      .filter((m) => !masques.has(m.id))
      .sort((a, b) => a.d - b.d);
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
    const masques = this.masques("appels");
    return blocs
      .flatMap((b) => b?.appels ?? [])
      .filter((a) => !masques.has(a.id))
      .sort((a, b) => b.d - a.d);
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
    return this.commander({ type: "sms", a: adresses, t: texte, ...(sim ? { sim } : {}) });
  }

  /** Chiffre et dépose une commande ; `d` (date de création) est chiffré avec le reste (§4). */
  private async commander(contenu: { type: string } & Record<string, unknown>): Promise<{ id: string; creeLe: number }> {
    const id = crypto.randomUUID();
    const creeLe = Date.now();
    const donnees = await chiffrerCommande(await this.cle, id, { v: 1, ...contenu, d: creeLe });
    await api.finday.creerCommande(id, donnees);
    return { id, creeLe };
  }
}

// --- Suivi d'une commande (§4) ------------------------------------------------------

export type ResultatCommande = "attente" | "faite" | "echec" | "expiree" | "injoignable";

/** État d'une commande et, pour un échec rapporté par un Finday récent, sa raison. */
export interface SuiviCommande {
  etat: ResultatCommande;
  motif?: MotifEchecFinday;
}

export const INTERVALLE_SUIVI = 3000;
/** Au bout de ce délai en attente, on prévient que le téléphone tarde, avant de le dire injoignable. */
export const DELAI_LENT = 30 * 1000;
/** Passé ce délai sans réponse du téléphone, on le dit injoignable. */
export const DELAI_SUIVI = 2 * 60 * 1000;

/**
 * Suit une commande jusqu'à son état final : l'avis temps réel du serveur y
 * met fin aussitôt ; à défaut (connexion coupée), l'état est relu toutes les
 * 3 s pendant 2 min au plus. Une coupure réseau passagère ne met pas fin au suivi.
 */
export async function suivreCommande(depot: DepotFinday, id: string, signal: AbortSignal): Promise<SuiviCommande> {
  const fin = Date.now() + DELAI_SUIVI;
  let avis: SuiviCommande | null = null;
  let reveil: (() => void) | null = null;
  const desabonner = depot.ecouterCommande(id, (etat, motif) => {
    avis = { etat, ...(motif ? { motif } : {}) };
    reveil?.();
  });
  try {
    while (!signal.aborted) {
      await new Promise<void>((resolu) => {
        const minuterie = setTimeout(resolu, INTERVALLE_SUIVI);
        reveil = () => (clearTimeout(minuterie), resolu());
        signal.addEventListener("abort", reveil, { once: true });
      });
      if (avis) return avis;
      if (signal.aborted) break;
      try {
        const suivi = await api.finday.commande(id);
        if (suivi.etat !== "attente") return { etat: suivi.etat, ...(suivi.motif ? { motif: suivi.motif } : {}) };
      } catch (e) {
        // Commande introuvable : elle a été purgée, le téléphone ne l'exécutera plus.
        if (e instanceof ErreurApi && e.statut === 404) return { etat: "injoignable" };
      }
      if (avis) return avis;
      if (Date.now() >= fin) return { etat: "injoignable" };
    }
    return { etat: "attente" };
  } finally {
    desabonner();
  }
}

export const messageFinday = (e: unknown): string =>
  e instanceof ErreurFinday || e instanceof ErreurApi ? e.message : "Chargement impossible. Réessayez dans un instant.";

export const estSyncCoupee = (e: unknown) => e instanceof ErreurApi && e.code === "finday_sync_coupee";
