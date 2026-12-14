import type { LigneSession } from "./lib/sessions";
import type { Boite } from "./temps-reel/boite";

export interface Bindings {
  DB: D1Database;
  BOITE: DurableObjectNamespace<Boite>;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Stockage des fichiers joints (Karaks Storage) : adresse publique, et clé secrète. */
  KARAKS_STORAGE_URL?: string;
  KARAKS_STORAGE_CLE?: string;
  /** Web Push : clé privée VAPID (JWK, secret) et contact annoncé aux services de notification. */
  VAPID_PRIVEE?: string;
  VAPID_CONTACT?: string;
  /** Application Android : identifiant et empreintes SHA-256 de ses clés de signature (séparées par des virgules). */
  ANDROID_PAQUET?: string;
  ANDROID_EMPREINTES?: string;
  /** Service SMS Mess (codes de vérification du téléphone) : adresse publique, et clé secrète. */
  MESS_URL?: string;
  MESS_CLE?: string;
  /** Liaison de service vers le Worker Mess (même compte Cloudflare). */
  MESS?: Fetcher;
  /** Compte de service Firebase (JSON de la console Firebase, secret) : notifications de l'application Finday. */
  FCM_COMPTE_SERVICE?: string;
  /** Clé partagée avec la CI de Finday : réveil des téléphones à la publication d'une version (secret). */
  FINDAY_PUBLICATION_CLE?: string;
  /** Comptes d'administration : identifiants UniChat séparés par des virgules (secret). */
  ADMINS?: string;
  /** Cloudflare Realtime TURN : identifiant de la clé TURN et son jeton (secrets) ; sans eux, STUN seul (docs/FINDAY.md §12). */
  CLOUDFLARE_TURN_CLE_ID?: string;
  CLOUDFLARE_TURN_JETON?: string;
  /**
   * Coffre de restauration de Finday : 32 octets aléatoires en base64 (secret), qui chiffrent les clés
   * de sauvegarde et signent les vérificateurs de code. Sans lui, les routes du coffre répondent 503
   * (docs/FINDAY.md §14). Le changer rend illisibles toutes les clés déjà déposées.
   */
  COFFRE_RESTAURATION_CLE?: string;
}

/**
 * Ce qui vient de l'extérieur, injecté pour que les tests remplacent Google
 * et l'horloge sans aucun interrupteur « mode test » dans le code livré.
 */
export interface Dependances {
  recuperer: typeof fetch;
  maintenant: () => number;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: {
    deps: Dependances;
    session: LigneSession;
  };
};
