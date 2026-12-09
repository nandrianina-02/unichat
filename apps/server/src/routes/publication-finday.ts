import { Hono } from "hono";
import { derniereVersion, notifierAnnonce, noterPublication } from "../lib/finday";
import { Refus } from "../lib/erreurs";
import type { AppEnv } from "../types";
import { MINUTE, ip, limiter } from "./outils";

/**
 * Appelée par la CI de Finday juste après la publication d'une version : les
 * téléphones abonnés au sujet des annonces sont réveillés, et l'agent Finday
 * y découvre la nouvelle version même quand l'application est fermée. Sans
 * ce réveil, il ne l'apprenait qu'à sa relève périodique, que les fabricants
 * (Samsung en tête) retardent de plusieurs heures.
 *
 * Pas de session : une clé partagée, le secret FINDAY_PUBLICATION_CLE, posée
 * aussi dans les secrets GitHub du dépôt Finday. Sans elle, l'adresse n'existe
 * pas (404), pour ne rien révéler.
 */
export const publicationFinday = new Hono<AppEnv>();

publicationFinday.post("/", async (c) => {
  await limiter(c, `publication-finday:${ip(c)}`, 10, 60 * MINUTE);
  const attendue = c.env.FINDAY_PUBLICATION_CLE;
  const recue = (c.req.header("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!attendue || !recue || !(await memeValeur(recue, attendue))) throw new Refus(404, "introuvable", "Adresse inconnue.");
  const { maintenant, recuperer } = c.get("deps");
  await notifierAnnonce(c.env, null, recuperer, maintenant());
  // Historique des publications de l'administration : la date exacte vient d'ici.
  const version = await derniereVersion(recuperer);
  if (version) await noterPublication(c.env.DB, version, "ci", maintenant());
  return c.body(null, 204);
});

/** Comparaison par empreinte : le temps de réponse ne dépend pas du nombre de caractères justes. */
async function memeValeur(a: string, b: string): Promise<boolean> {
  const encodeur = new TextEncoder();
  const [ea, eb] = await Promise.all([crypto.subtle.digest("SHA-256", encodeur.encode(a)), crypto.subtle.digest("SHA-256", encodeur.encode(b))]);
  const va = new Uint8Array(ea);
  const vb = new Uint8Array(eb);
  let difference = 0;
  for (let i = 0; i < va.length; i++) difference |= va[i]! ^ vb[i]!;
  return difference === 0;
}
