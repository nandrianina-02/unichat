import { z } from "zod";

/** Une connexion en attente vaut deux minutes : le QR code est renouvelé ensuite (FINDAY.md §9). */
export const CONNEXION_QR = { duree: 2 * 60 * 1000, sondage: 2000 } as const;

/** Canal : 16 octets en base64 URL, comme une liaison. */
export const schemaCanalQr = z.string().regex(/^[A-Za-z0-9_-]{22}$/, "Code de connexion invalide.");
/** Jeton de sondage : 32 octets en base64 URL, envoyé en en-tête `X-Sondage`. */
export const schemaSondageQr = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Sondage invalide.");

export interface NouvelleConnexionQr {
  canal: string;
  sondage: string;
  expireLe: number;
}

export interface EtatConnexionQr {
  etat: "attente" | "approuvee" | "expiree" | "utilisee";
}

export interface InfosConnexionQr {
  appareil: string;
  ville: string | null;
  pays: string | null;
  expireLe: number;
}
