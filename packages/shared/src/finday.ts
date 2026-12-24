import { z } from "zod";

/*
 * Finday dans UniChat : configuration à distance, annonces de l'agent Finday,
 * synchronisation chiffrée des SMS, appels et contacts vers le web, commandes
 * d'envoi du web vers le téléphone. Contrat complet : docs/FINDAY.md.
 */

/**
 * `photos` : vignettes de contacts ; `appareil` : état du téléphone (liste de
 * ses SIM) ; `pieces` : images des MMS (FINDAY.md section 16). Le serveur les
 * traite comme les autres blocs, sans les lire.
 */
export const TYPES_SYNC_FINDAY = ["sms", "appels", "contacts", "photos", "appareil", "pieces"] as const;
export type TypeSyncFinday = (typeof TYPES_SYNC_FINDAY)[number];

export const MOTIF_BLOC_FINDAY = /^[A-Za-z0-9_-]{1,64}$/;
/** Bloc chiffré en base64 : 512 Kio au plus. */
export const TAILLE_MAX_BLOC_FINDAY = 512 * 1024;
export const QUOTA_BLOCS_FINDAY = 3000;
export const QUOTA_OCTETS_FINDAY = 40 * 1024 * 1024;
/**
 * Part du stockage D1 gratuit (5 Go pour tout UniChat) que Finday ne doit pas
 * dépasser : le reste sert à la messagerie. L'administration alerte à 80 %.
 */
export const BUDGET_OCTETS_FINDAY = 2 * 1024 * 1024 * 1024;
/** D1 gratuit : 100 000 écritures par jour pour tout le service ; on alerte quand Finday en estime 50 000. */
export const ALERTE_ECRITURES_JOUR_FINDAY = 50_000;
/** Seuil d'alerte du stockage, en part du budget. */
export const ALERTE_STOCKAGE_FINDAY = 0.8;
/** Une commande non exécutée après ce délai n'est plus envoyée par le téléphone. */
export const DUREE_COMMANDE_FINDAY = 24 * 60 * 60 * 1000;
/** Sujet Firebase des annonces à tous : un seul envoi, quel que soit le nombre d'appareils. */
export const SUJET_ANNONCES_FINDAY = "finday-annonces";

// Base64 « URL » sans remplissage : la forme que produit versBase64, sur le web comme dans Finday.
const base64 = z.string().regex(/^[A-Za-z0-9_-]+$/);

export const schemaTypeSyncFinday = z.enum(TYPES_SYNC_FINDAY);
export const schemaBlocFinday = z.string().regex(MOTIF_BLOC_FINDAY);

export interface ConfigFinday {
  versionMin: number;
  messagerieInternet: boolean;
  syncWeb: boolean;
}

export const schemaAppareilFinday = z
  .object({
    versionCode: z.number().int().min(0).max(100_000_000),
    versionNom: z.string().min(1).max(40),
    syncWeb: z.boolean(),
  })
  .strict();
export type AppareilFinday = z.infer<typeof schemaAppareilFinday>;

export interface TexteAnnonceFinday {
  fr: string;
  en?: string;
  mg?: string;
}

export interface AnnonceFinday {
  id: string;
  /** Date de publication, en millisecondes. */
  date: number;
  texte: TexteAnnonceFinday;
  lien?: string;
  versionMin?: number;
  versionMax?: number;
}

export interface ReponseAnnoncesFinday {
  annonces: AnnonceFinday[];
}

export interface MetaBlocFinday {
  type: TypeSyncFinday;
  bloc: string;
  majLe: number;
  taille: number;
}

export const schemaDepotBlocFinday = z
  .object({ donnees: base64.max(TAILLE_MAX_BLOC_FINDAY) })
  .strict();

export const schemaCommandeFinday = z
  .object({
    id: z.string().uuid(),
    donnees: base64.max(64 * 1024),
  })
  .strict();

export type EtatCommandeFinday = "attente" | "faite" | "echec" | "expiree";

export interface CommandeFinday {
  id: string;
  donnees: string;
  creeLe: number;
}

/** Raison d'un échec rapportée par le téléphone (docs/FINDAY.md §15). */
export const MOTIFS_ECHEC_FINDAY = ["role", "permission", "introuvable", "sim", "refusee", "envoi"] as const;
export type MotifEchecFinday = (typeof MOTIFS_ECHEC_FINDAY)[number];

export interface SuiviCommandeFinday {
  id: string;
  etat: EtatCommandeFinday;
  creeLe: number;
  traiteeLe: number | null;
  /** Seulement pour un échec rapporté par un Finday récent. */
  motif: MotifEchecFinday | null;
}

/** Un ancien Finday n'envoie que `etat` ; un motif n'accompagne qu'un échec. */
export const schemaResultatCommandeFinday = z.discriminatedUnion("etat", [
  z.object({ etat: z.literal("faite") }).strict(),
  z.object({ etat: z.literal("echec"), motif: z.enum(MOTIFS_ECHEC_FINDAY).optional() }).strict(),
]);
export type ResultatCommandeFinday = z.infer<typeof schemaResultatCommandeFinday>;

// --- Rapports de plantage (docs/FINDAY.md §11) --------------------------------------

/** Trace de pile : 16 Kio au plus (en caractères ; Finday n'envoie que de l'ASCII). */
export const TAILLE_MAX_TRACE_PLANTAGE = 16 * 1024;
/** Conservation côté serveur : 30 jours, 5 000 rapports au plus. */
export const DUREE_PLANTAGES_FINDAY = 30 * 24 * 60 * 60 * 1000;
export const MAX_PLANTAGES_FINDAY = 5000;

export const schemaPlantageFinday = z
  .object({
    id: z.string().uuid(),
    /** Date du plantage côté téléphone, en millisecondes ; le serveur date la réception lui-même. */
    date: z.number().int().min(0).max(8_640_000_000_000_000),
    versionCode: z.number().int().min(0).max(100_000_000),
    versionNom: z.string().min(1).max(40),
    appareil: z.string().min(1).max(100),
    android: z.number().int().min(1).max(1000),
    trace: z.string().min(1).max(TAILLE_MAX_TRACE_PLANTAGE),
  })
  .strict();
export type PlantageFinday = z.infer<typeof schemaPlantageFinday>;

/** Plantages identiques (même empreinte de trace), sur 7 jours. */
export interface GroupePlantageFinday {
  empreinte: string;
  nombre: number;
  /** Date de réception du plus récent, en millisecondes. */
  dernier: number;
  versions: number[];
  appareils: string[];
  trace: string;
}

export interface ReponsePlantagesFinday {
  groupes: GroupePlantageFinday[];
}

// --- Administration ---------------------------------------------------------------

const texteAnnonce = z.string().trim().min(1).max(1000);

export const schemaNouvelleAnnonceFinday = z
  .object({
    texte: z.object({ fr: texteAnnonce, en: texteAnnonce.optional(), mg: texteAnnonce.optional() }).strict(),
    lien: z.string().url().max(500).startsWith("https://").optional(),
    cible: z.string().min(1).max(64).optional(),
    versionMin: z.number().int().min(0).optional(),
    versionMax: z.number().int().min(0).optional(),
    notifier: z.boolean(),
  })
  .strict();
export type NouvelleAnnonceFinday = z.infer<typeof schemaNouvelleAnnonceFinday>;

export interface AnnonceFindayAdmin extends AnnonceFinday {
  cible: { id: string; nom: string } | null;
  auteurNom: string | null;
  retireeLe: number | null;
}

/** Plafond d'écritures D1 de l'offre gratuite, pour tout le service. */
export const LIMITE_ECRITURES_JOUR_D1 = 100_000;

export const schemaReglagesFinday = z
  .object({
    versionMin: z.number().int().min(0).max(100_000_000).optional(),
    messagerieInternet: z.boolean().optional(),
    syncWeb: z.boolean().optional(),
    /** Seuil d'alerte du stockage, en pourcentage du budget de Finday. */
    seuilStockage: z.number().int().min(10).max(100).optional(),
    /** Seuil d'alerte des écritures estimées sur 24 h. */
    seuilEcritures: z.number().int().min(1_000).max(LIMITE_ECRITURES_JOUR_D1).optional(),
  })
  .strict();
export type ReglagesFinday = z.infer<typeof schemaReglagesFinday>;

/** Fenêtre d'observation du tableau de bord et de l'activité. */
export const PERIODES_FINDAY = ["24h", "7j", "30j"] as const;
export type PeriodeFinday = (typeof PERIODES_FINDAY)[number];
export const schemaPeriodeFinday = z.enum(PERIODES_FINDAY).catch("30j");

/** Normal sous 75 % du seuil, avertissement au-delà, critique une fois le seuil atteint. */
export type NiveauQuota = "normal" | "avertissement" | "critique";

export interface TableauFinday {
  periode: PeriodeFinday;
  /** Appareils vus dans la période (rapport de version), plus ceux qui n'ont qu'un jeton de réveil. */
  appareilsActifs: number;
  /** Parmi eux, ceux qui n'ont pas de jeton de réveil : rien ne leur arrive Finday fermée. */
  appareilsSansReveil: number;
  comptes: number;
  versions: { code: number; nom: string; nombre: number }[];
  comptesSyncWeb: number;
  blocs: number;
  octets: number;
  /** Commandes du web créées dans la période, par état. */
  commandes: Record<EtatCommandeFinday, number>;
  quotas: QuotasFinday;
}

/** Les cinq comptes qui occupent le plus de place : nom et décomptes seulement, jamais de contenu. */
export interface GrosCompteFinday {
  id: string;
  nom: string;
  octets: number;
  blocs: number;
}

export interface QuotasFinday {
  budgetOctets: number;
  /** Octets stockés rapportés au budget (1 = budget atteint). */
  partStockage: number;
  grosComptes: GrosCompteFinday[];
  /** Blocs écrits dans les dernières 24 h : estimation basse des écritures D1 de Finday. */
  ecritures24h: number;
  limiteEcritures: number;
  /** Seuils d'alerte en vigueur (réglables) : part du budget et nombre d'écritures par jour. */
  seuilStockage: number;
  seuilEcritures: number;
  niveauStockage: NiveauQuota;
  niveauEcritures: NiveauQuota;
  alerteStockage: boolean;
  alerteEcritures: boolean;
}

/** Une version de Finday publiée, et le nombre d'appareils actifs (30 j) qui l'ont aujourd'hui. */
export interface PublicationFinday {
  versionCode: number;
  versionNom: string;
  /** Date de publication (signalée par la CI) ou, à défaut, date où le serveur l'a constatée. */
  le: number;
  source: "ci" | "constatee";
  appareils: number;
}

export type StatutEvenementFinday = "ok" | "attente" | "erreur" | "info";

/** Un événement de l'activité récente : jamais de contenu de SMS, de commande ni de bloc. */
export interface EvenementFinday {
  type: "commande" | "synchronisation" | "plantage" | "publication" | "annonce" | "reglages" | "appareil";
  le: number;
  titre: string;
  detail: string | null;
  statut: StatutEvenementFinday;
  /** Compte concerné, pour ouvrir sa fiche. */
  compteId: string | null;
}

/** Un compte qui utilise Finday, pour la liste de l'administration. */
export interface UtilisateurFinday {
  id: string;
  nom: string;
  pseudo: string | null;
  telephone: string | null;
  /** Appareils Finday du compte (rapport de version ou jeton de notification). */
  appareils: number;
  /** null : l'appareil n'a pas encore envoyé de rapport (version antérieure au rapport). */
  versionCode: number | null;
  versionNom: string | null;
  syncWeb: boolean;
  vuLe: number;
}

/**
 * Un téléphone où Finday est connectée à un compte, pour la liste « Appareils »
 * de l'administration. Un téléphone sans compte Internet ne contacte jamais le
 * serveur : il n'y figure pas.
 */
export interface AppareilFindayAdmin {
  /** Identifiant de la session : stable tant que le téléphone reste connecté. */
  id: string;
  /** Tel que le téléphone l'a déclaré à la connexion (« Samsung SM-A065F »). */
  appareil: string;
  marque: string;
  modele: string;
  utilisateurId: string;
  nom: string;
  pseudo: string | null;
  /** Numéros rattachés au compte, le principal en premier ; vide pour un compte sans numéro. */
  numeros: string[];
  versionCode: number | null;
  versionNom: string | null;
  /** Le téléphone a un jeton de réveil : il reçoit les messages et appels Finday fermée. */
  notifications: boolean;
  syncWeb: boolean;
  connecteLe: number;
  vuLe: number;
}

export interface VersionPubliee {
  versionCode: number;
  versionName: string;
  notes: string;
}

export interface VersionsFinday {
  derniere: VersionPubliee | null;
  versionMin: number;
  /** Publications connues du serveur, la plus récente d'abord. */
  historique: PublicationFinday[];
}

// --- Coffre de restauration de la sauvegarde en ligne (docs/FINDAY.md §14) -------------

/**
 * Essais accordés pour le code à 6 chiffres. Le code seul ne résisterait pas à
 * une recherche hors ligne (un million de possibilités) : c'est ce compteur,
 * tenu par le serveur, qui le rend sûr. Au dernier échec, la clé est détruite.
 */
export const ESSAIS_COFFRE_FINDAY = 10;

/**
 * Code trop facile à deviner : six chiffres identiques, suite croissante ou
 * décroissante (123456, 987654), motif répété (121212, 123123) ou paires
 * (112233). Ce sont les premiers essayés par qui devine ; avec dix essais
 * seulement, les écarter suffit à rendre le hasard efficace. La même règle
 * est appliquée par Finday avant l'envoi (CodeCoffre.kt).
 */
export function codeCoffreFaible(code: string): boolean {
  if (!/^\d{6}$/.test(code)) return true;
  const c = [...code].map(Number);
  const ecarts = c.slice(1).map((v, i) => v - c[i]!);
  if (ecarts.every((e) => e === 0)) return true;
  if (ecarts.every((e) => e === 1) || ecarts.every((e) => e === -1)) return true;
  if (code.slice(0, 2).repeat(3) === code || code.slice(0, 3).repeat(2) === code) return true;
  if (c[0] === c[1] && c[2] === c[3] && c[4] === c[5]) return true;
  return false;
}

const schemaCodeCoffre = z.string().regex(/^\d{6}$/, "Le code doit compter 6 chiffres.");

/** Clé de 32 octets en base64 « URL » sans remplissage : 43 caractères. */
export const schemaCleCoffreFinday = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Clé de restauration invalide.");

export const schemaDepotCoffreFinday = z
  .object({
    cle: schemaCleCoffreFinday,
    code: schemaCodeCoffre.refine((code) => !codeCoffreFaible(code), "Code trop facile à deviner : évitez les suites et les répétitions."),
  })
  .strict();
export type DepotCoffreFinday = z.infer<typeof schemaDepotCoffreFinday>;

/** À l'ouverture, un code « faible » est un essai comme un autre : seul le format est vérifié. */
export const schemaOuvertureCoffreFinday = z.object({ code: schemaCodeCoffre }).strict();

export interface EtatCoffreFinday {
  existe: boolean;
  /** Dix mauvais codes : la clé a été effacée, la sauvegarde ne peut plus être ouverte par code. */
  detruit: boolean;
  essaisRestants: number;
}

export interface OuvertureCoffreFinday {
  /** La clé de la sauvegarde, en base64 « URL ». */
  cle: string;
}

/** Corps de la réponse 403 `code_incorrect`. */
export interface RefusCoffreFinday {
  erreur: "code_incorrect";
  code: "code_incorrect";
  message: string;
  essaisRestants: number;
}
