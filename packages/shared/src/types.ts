import type { AjoutGroupes, Visibilite, VisibiliteEnLigne } from "./profil";

export type Plateforme = "web" | "android" | "desktop";

/** Le compte connecté, tel que le voit son propriétaire. */
export interface Moi {
  id: string;
  email: string;
  nom: string;
  /** Absent tant que l'accueil n'est pas terminé. */
  pseudo: string | null;
  infos: string;
  /** Version de la photo (sert à invalider le cache), absente sans photo. */
  photo: string | null;
  visibilitePhoto: Visibilite;
  visibiliteInfos: Visibilite;
  trouvableParEmail: boolean;
  /** Numéro vérifié par SMS (+261…), visible de soi seul ; il sert à être trouvé. */
  telephone: string | null;
  /** Tous les numéros vérifiés du compte (deux au plus, double SIM), le principal d'abord. */
  telephones: string[];
  trouvableParTelephone: boolean;
  /** Comment ce compte s'ouvre : par Google, ou par son seul numéro de téléphone. */
  connexion: "google" | "telephone";
  /** Numéro en attente du code reçu par SMS. */
  verificationTelephone: { numero: string; expireLe: number } | null;
  /** Qui voit ma dernière connexion ; « personne » m'empêche aussi de voir celle des autres. */
  visibiliteVu: Visibilite;
  enLigne: VisibiliteEnLigne;
  /** Désactivées : je n'envoie ni ne vois les confirmations de lecture (discussions à deux). */
  confirmationsLecture: boolean;
  ajoutGroupes: AjoutGroupes;
  sessionId: string;
  /** Compte d'administration (secret ADMINS du serveur) : l'espace Administration lui est ouvert. */
  admin: boolean;
}

/** Une autre personne, réduite à ce que ses réglages de confidentialité laissent voir. */
export interface CarteProfil {
  id: string;
  nom: string;
  pseudo: string | null;
  infos: string | null;
  photo: string | null;
  estContact: boolean;
  estSoi: boolean;
  /** Je l'ai bloquée. L'inverse n'est jamais révélé : la personne bloquée n'en est pas avertie. */
  bloque: boolean;
}

export interface AppareilConnecte {
  id: string;
  plateforme: Plateforme;
  appareil: string;
  ville: string | null;
  pays: string | null;
  creeLe: number;
  vuLe: number;
  actuel: boolean;
}

export type TypeEvenement =
  | "connexion"
  | "deconnexion"
  | "session_revoquee"
  | "reutilisation_jeton"
  | "pseudo_modifie"
  | "compte_suspendu"
  | "suspension_levee"
  | "appareil_relie"
  | "connexion_qr"
  | "cles_reinitialisees"
  | "telephone_ajoute"
  | "telephone_retire";

export interface EvenementSecurite {
  id: string;
  type: TypeEvenement;
  sessionId: string | null;
  appareil: string | null;
  ville: string | null;
  pays: string | null;
  creeLe: number;
  /** Pour une connexion : l'appareil est-il encore connecté ? */
  sessionActive: boolean;
}

/** Réponse d'erreur de l'API : un code stable pour le programme, un message pour la personne. */
export interface ErreurApiCorps {
  erreur: string;
  /**
   * Code précis du refus (numero_invalide, code_sms_incorrect…), pour qu'une
   * application dans une autre langue traduise le message. Absent des
   * réponses d'un serveur plus ancien ; vaut `erreur` quand rien de plus
   * précis n'existe.
   */
  code?: string;
  message: string;
}
