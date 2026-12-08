import { z } from "zod";

/**
 * Serveurs ICE d'un appel vocal (docs/FINDAY.md §12). Même forme que
 * RTCIceServer : le client les passe tels quels à la connexion WebRTC.
 */
export const schemaServeurIce = z.object({
  urls: z.array(z.string().min(1).max(300)).min(1).max(12),
  username: z.string().max(500).optional(),
  credential: z.string().max(500).optional(),
});
export type ServeurIce = z.infer<typeof schemaServeurIce>;

export const schemaReponseIce = z.object({
  iceServers: z.array(schemaServeurIce).min(1).max(6),
  /** Fin de validité des identifiants, en millisecondes depuis 1970. */
  expireLe: z.number().int(),
});
export type ReponseIce = z.infer<typeof schemaReponseIce>;

/** Durée demandée à Cloudflare pour les identifiants TURN, en secondes. */
export const DUREE_ICE_SECONDES = 3600;
