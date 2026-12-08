import { Hono } from "hono";
import { schemaPlantageFinday } from "@unichat/shared";
import { deposerPlantage } from "../lib/finday";
import type { AppEnv } from "../types";
import { MINUTE, corpsJson, ip, limiter } from "./outils";

/**
 * Dépôt des rapports de plantage de Finday (docs/FINDAY.md §11).
 *
 * Monté à part de /api/finday : ce routeur exige une session sur `*`, or un
 * rapport part au lancement suivant un plantage, parfois avant toute connexion,
 * et doit rester anonyme. Aucune donnée de compte n'est lue ni conservée ; l'IP
 * ne sert qu'à la limite horaire (compteur éphémère, effacé sous 24 h).
 */
export const plantagesFinday = new Hono<AppEnv>();

plantagesFinday.post("/", async (c) => {
  await limiter(c, `plantage-finday:${ip(c)}`, 20, 60 * MINUTE);
  const rapport = await corpsJson(c, schemaPlantageFinday);
  await deposerPlantage(c.env.DB, rapport, c.get("deps").maintenant());
  // Même réponse pour un doublon : Finday efface son fichier dans les deux cas.
  return c.body(null, 204);
});
