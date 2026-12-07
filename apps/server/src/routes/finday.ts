import { Hono, type Context } from "hono";
import {
  schemaAppareilFinday,
  schemaBlocFinday,
  schemaCommandeFinday,
  schemaDepotBlocFinday,
  schemaResultatCommandeFinday,
  schemaTypeSyncFinday,
  type ReponseAnnoncesFinday,
  type TypeSyncFinday,
} from "@unichat/shared";
import { z } from "zod";
import { refus } from "../lib/erreurs";
import {
  annoncesPour,
  commandesEnAttente,
  creerCommande,
  deposerBloc,
  effacerCopies,
  enregistrerAppareil,
  enregistrerResultat,
  exigerSyncActive,
  lireBloc,
  lireConfig,
  listerBlocs,
  reveillerAppareils,
  suivreCommande,
  supprimerBloc,
} from "../lib/finday";
import type { AppEnv } from "../types";
import { exigerSession } from "./garde";
import { MINUTE, corpsJson, limiter } from "./outils";

/** Finday : configuration, annonces, copies chiffrées et commandes d'envoi. Contrat : docs/FINDAY.md. */
export const finday = new Hono<AppEnv>();
finday.use("*", exigerSession);

const schemaListe = z.object({
  type: schemaTypeSyncFinday.optional(),
  depuis: z.coerce.number().int().min(0).default(0),
});

function cible(c: Context<AppEnv>): { type: TypeSyncFinday; bloc: string } {
  const type = schemaTypeSyncFinday.safeParse(c.req.param("type"));
  const bloc = schemaBlocFinday.safeParse(c.req.param("bloc"));
  if (!type.success || !bloc.success) throw refus.requete("Type ou bloc invalide.");
  return { type: type.data, bloc: bloc.data };
}

finday.get("/config", async (c) => c.json(await lireConfig(c.env.DB)));

finday.post("/appareil", async (c) => {
  const a = await corpsJson(c, schemaAppareilFinday);
  const s = c.get("session");
  await enregistrerAppareil(c.env.DB, s.id, s.utilisateur_id, a, c.get("deps").maintenant());
  return c.body(null, 204);
});

finday.get("/annonces", async (c) => {
  const reponse: ReponseAnnoncesFinday = { annonces: await annoncesPour(c.env.DB, c.get("session").utilisateur_id, c.get("deps").maintenant()) };
  return c.json(reponse);
});

// --- Copies chiffrées ----------------------------------------------------------------

finday.get("/sync", async (c) => {
  const q = schemaListe.safeParse(c.req.query());
  if (!q.success) throw refus.requete("Paramètres invalides.");
  return c.json({ blocs: await listerBlocs(c.env.DB, c.get("session").utilisateur_id, q.data.type ?? null, q.data.depuis) });
});

finday.get("/sync/:type/:bloc", async (c) => {
  const { type, bloc } = cible(c);
  const l = await lireBloc(c.env.DB, c.get("session").utilisateur_id, type, bloc);
  if (!l) throw refus.introuvable("Bloc inconnu.");
  return c.json(l);
});

finday.put("/sync/:type/:bloc", async (c) => {
  const { type, bloc } = cible(c);
  await exigerSyncActive(c.env.DB);
  const { donnees } = await corpsJson(c, schemaDepotBlocFinday);
  const majLe = await deposerBloc(c.env.DB, c.get("session").utilisateur_id, type, bloc, donnees, c.get("deps").maintenant());
  return c.json({ majLe });
});

finday.delete("/sync/:type/:bloc", async (c) => {
  const { type, bloc } = cible(c);
  await supprimerBloc(c.env.DB, c.get("session").utilisateur_id, type, bloc);
  return c.body(null, 204);
});

finday.delete("/sync", async (c) => {
  await effacerCopies(c.env.DB, c.get("session").utilisateur_id);
  return c.body(null, 204);
});

// --- Commandes du web vers le téléphone ------------------------------------------------

finday.post("/commandes", async (c) => {
  await exigerSyncActive(c.env.DB);
  const { id, donnees } = await corpsJson(c, schemaCommandeFinday);
  const utilisateurId = c.get("session").utilisateur_id;
  const { maintenant, recuperer } = c.get("deps");
  // Chaque commande réveille le téléphone : un plafond évite d'en faire un outil de harcèlement.
  await limiter(c, `finday-commande:${utilisateurId}`, 120, 60 * MINUTE);
  await creerCommande(c.env.DB, utilisateurId, id, donnees, maintenant());
  // La commande est rangée : un réveil raté n'est pas une erreur, le téléphone la lira à sa prochaine synchronisation.
  await reveillerAppareils(c.env, utilisateurId, { type: "finday_commande" }, recuperer, maintenant()).catch(() => undefined);
  return c.json({ id }, 201);
});

finday.get("/commandes", async (c) => {
  return c.json({ commandes: await commandesEnAttente(c.env.DB, c.get("session").utilisateur_id, c.get("deps").maintenant()) });
});

finday.get("/commandes/:id", async (c) => {
  const id = z.string().uuid().safeParse(c.req.param("id"));
  if (!id.success) throw refus.introuvable("Commande inconnue.");
  const suivi = await suivreCommande(c.env.DB, c.get("session").utilisateur_id, id.data, c.get("deps").maintenant());
  if (!suivi) throw refus.introuvable("Commande inconnue.");
  return c.json(suivi);
});

finday.post("/commandes/:id", async (c) => {
  const id = z.string().uuid().safeParse(c.req.param("id"));
  if (!id.success) throw refus.introuvable("Commande inconnue.");
  const { etat } = await corpsJson(c, schemaResultatCommandeFinday);
  await enregistrerResultat(c.env.DB, c.get("session").utilisateur_id, id.data, etat, c.get("deps").maintenant());
  return c.body(null, 204);
});
