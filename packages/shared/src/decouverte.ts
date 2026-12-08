import { z } from "zod";
import type { CarteProfil } from "./types";

/*
 * Découverte des contacts par fragment d'empreinte (Finday). Le client calcule
 * l'empreinte SHA-256 de chaque numéro de son répertoire, ramené à la forme
 * « +2613XXXXXXXX », et n'en envoie que les 6 premiers caractères
 * hexadécimaux. Le serveur renvoie les comptes trouvables dont l'empreinte
 * commence ainsi ; la correspondance exacte se fait sur le téléphone.
 */

export const LONGUEUR_PREFIXE = 6;
export const MAX_PREFIXES = 2000;

export const schemaDecouverte = z
  .object({
    prefixes: z
      .array(z.string().regex(new RegExp(`^[0-9a-f]{${LONGUEUR_PREFIXE}}$`)))
      .min(1)
      .max(MAX_PREFIXES),
  })
  .strict();

export type DemandeDecouverte = z.infer<typeof schemaDecouverte>;

export interface Decouvert {
  /** Empreinte complète du numéro : le client la compare aux siennes. */
  empreinte: string;
  carte: CarteProfil;
}

export interface ReponseDecouverte {
  trouves: Decouvert[];
  /**
   * Présent (à vrai) seulement quand le plafond quotidien de comptes révélés
   * est atteint : la liste est alors tronquée, voire vide. Absent sinon, pour
   * ne rien changer à la forme que les clients existants connaissent.
   */
  plafondAtteint?: true;
}

/** Comptes révélés par jour et par lecteur : avec numéro vérifié, puis sans (docs/FINDAY.md §6). */
export const PLAFOND_REVELES_JOUR = 300;
export const PLAFOND_REVELES_JOUR_SANS_NUMERO = 100;

/** Enregistrement d'un jeton Firebase de l'application Finday. */
export const schemaJetonFcm = z.object({ jeton: z.string().min(20).max(4096) }).strict();
