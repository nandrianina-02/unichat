import { Hono } from "hono";
import { serveursIce } from "../lib/appels";
import type { AppEnv } from "../types";
import { exigerSession } from "./garde";
import { MINUTE, limiter } from "./outils";

/** Appels vocaux par Internet (docs/FINDAY.md §12). */
export const appels = new Hono<AppEnv>();
appels.use("*", exigerSession);

/**
 * Identifiants TURN temporaires. Une demande par appel suffit : 60 par heure
 * protège le quota gratuit de Cloudflare d'un client qui boucle.
 */
appels.get("/ice", async (c) => {
  await limiter(c, `appels-ice:${c.get("session").utilisateur_id}`, 60, 60 * MINUTE);
  return c.json(await serveursIce(c.env, c.get("deps").recuperer, c.get("deps").maintenant()));
});
