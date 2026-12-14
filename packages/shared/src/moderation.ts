import { z } from "zod";
import { LIMITE_TEXTE } from "./temps-reel";

/** Messages joints à un signalement : les derniers de la personne ou du groupe, comme le fait WhatsApp. */
export const MESSAGES_SIGNALES = 5;

export const schemaBlocage = z.object({ id: z.string().uuid("Identifiant invalide.") }).strict();

/** Motifs d'un signalement, dans l'ordre où les applications les proposent. */
export const MOTIFS_SIGNALEMENT = ["spam", "harcelement", "inapproprie", "usurpation", "autre"] as const;
export type MotifSignalement = (typeof MOTIFS_SIGNALEMENT)[number];

export const LIBELLES_MOTIF: Record<MotifSignalement, string> = {
  spam: "Spam ou arnaque",
  harcelement: "Harcèlement",
  inapproprie: "Contenu inapproprié",
  usurpation: "Usurpation d'identité",
  autre: "Autre",
};

/** Détails libres d'un signalement : quelques phrases, pas un dossier. */
export const LIMITE_DETAILS_SIGNALEMENT = 500;

/**
 * Signalement d'une personne ou d'un groupe. Le serveur ne garde pas les
 * messages : c'est l'application qui joint les derniers reçus, et seulement
 * ceux-là (jamais ceux de la personne qui signale).
 */
export const schemaSignalement = z
  .object({
    type: z.enum(["personne", "groupe"]),
    cible: z.string().uuid("Identifiant invalide."),
    messages: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            de: z.string().uuid(),
            texte: z.string().max(LIMITE_TEXTE),
            le: z.number().int().nonnegative(),
            media: z.object({ type: z.enum(["image", "video", "audio", "document"]), nom: z.string().max(180) }).strict().optional(),
          })
          .strict(),
      )
      .max(MESSAGES_SIGNALES),
    /** Bloquer la personne dans la foulée (signalement d'une personne seulement). */
    bloquer: z.boolean().default(false),
    /**
     * Facultatif pour les versions des applications antérieures au motif ;
     * les applications à jour l'envoient toujours.
     */
    motif: z.enum(MOTIFS_SIGNALEMENT).optional(),
    details: z.string().trim().max(LIMITE_DETAILS_SIGNALEMENT, `${LIMITE_DETAILS_SIGNALEMENT} caractères au plus.`).optional(),
  })
  .strict();
export type Signalement = z.input<typeof schemaSignalement>;
