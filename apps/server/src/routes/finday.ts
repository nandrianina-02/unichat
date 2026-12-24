import { Hono, type Context } from "hono";
import {
  schemaAppareilFinday,
  schemaBlocFinday,
  schemaCommandeFinday,
  schemaDepotBlocFinday,
  schemaDepotCoffreFinday,
  schemaOuvertureCoffreFinday,
  schemaResultatCommandeFinday,
  schemaTypeSyncFinday,
  type OuvertureCoffreFinday,
  type RefusCoffreFinday,
  type ReponseAnnoncesFinday,
  type TypeSyncFinday,
} from "@unichat/shared";
import { z } from "zod";
import { clesServeur, deposerCoffre, etatCoffre, ouvrirCoffre, supprimerCoffre } from "../lib/coffre-finday";
import { refus } from "../lib/erreurs";
import {
  annoncesPour,
  aviserCommandeFinday,
  aviserFinday,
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
  if (!type.success || !bloc.success) throw refus.requete("Type ou bloc invalide.", "bloc_invalide");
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
  if (!q.success) throw refus.requete("Paramètres invalides.", "parametres_invalides");
  return c.json({ blocs: await listerBlocs(c.env.DB, c.get("session").utilisateur_id, q.data.type ?? null, q.data.depuis) });
});

finday.get("/sync/:type/:bloc", async (c) => {
  const { type, bloc } = cible(c);
  const l = await lireBloc(c.env.DB, c.get("session").utilisateur_id, type, bloc);
  if (!l) throw refus.introuvable("Bloc inconnu.", "bloc_inconnu");
  return c.json(l);
});

finday.put("/sync/:type/:bloc", async (c) => {
  const { type, bloc } = cible(c);
  await exigerSyncActive(c.env.DB);
  const { donnees } = await corpsJson(c, schemaDepotBlocFinday);
  const utilisateurId = c.get("session").utilisateur_id;
  const { majLe, change } = await deposerBloc(c.env.DB, utilisateurId, type, bloc, donnees, c.get("deps").maintenant());
  // Contenu identique : rien de neuf à relire pour la page.
  if (change) await aviserFinday(c.env, utilisateurId, { t: "finday_bloc", type, bloc, majLe });
  return c.json({ majLe });
});

finday.delete("/sync/:type/:bloc", async (c) => {
  const { type, bloc } = cible(c);
  const utilisateurId = c.get("session").utilisateur_id;
  if (await supprimerBloc(c.env.DB, utilisateurId, type, bloc)) {
    await aviserFinday(c.env, utilisateurId, { t: "finday_bloc", type, bloc, majLe: null });
  }
  return c.body(null, 204);
});

finday.delete("/sync", async (c) => {
  const utilisateurId = c.get("session").utilisateur_id;
  await effacerCopies(c.env.DB, utilisateurId);
  await aviserFinday(c.env, utilisateurId, { t: "finday_bloc", type: null, bloc: null, majLe: null });
  return c.body(null, 204);
});

// --- Commandes du web vers le téléphone ------------------------------------------------

finday.post("/commandes", async (c) => {
  await exigerSyncActive(c.env.DB);
  const { id, donnees } = await corpsJson(c, schemaCommandeFinday);
  const utilisateurId = c.get("session").utilisateur_id;
  const { maintenant, recuperer } = c.get("deps");
  // Chaque commande réveille le téléphone : un plafond évite d'en faire un outil de harcèlement.
  // 300 : les actions du web (lu, archiver, supprimer…) passent aussi par ici, une par conversation.
  await limiter(c, `finday-commande:${utilisateurId}`, 300, 60 * MINUTE);
  await creerCommande(c.env.DB, utilisateurId, id, donnees, maintenant());
  // La commande est rangée : un réveil raté n'est pas une erreur, le téléphone la lira à sa prochaine synchronisation.
  // Finday ouverte l'apprend par sa connexion temps réel, Finday fermée par Firebase : les deux partent ensemble.
  await Promise.all([
    aviserCommandeFinday(c.env, utilisateurId),
    reveillerAppareils(c.env, utilisateurId, { type: "finday_commande" }, recuperer, maintenant()).catch(() => undefined),
  ]);
  return c.json({ id }, 201);
});

finday.get("/commandes", async (c) => {
  return c.json({ commandes: await commandesEnAttente(c.env.DB, c.get("session").utilisateur_id, c.get("deps").maintenant()) });
});

finday.get("/commandes/:id", async (c) => {
  const id = z.string().uuid().safeParse(c.req.param("id"));
  if (!id.success) throw refus.introuvable("Commande inconnue.", "commande_inconnue");
  const suivi = await suivreCommande(c.env.DB, c.get("session").utilisateur_id, id.data, c.get("deps").maintenant());
  if (!suivi) throw refus.introuvable("Commande inconnue.", "commande_inconnue");
  return c.json(suivi);
});

finday.post("/commandes/:id", async (c) => {
  const id = z.string().uuid().safeParse(c.req.param("id"));
  if (!id.success) throw refus.introuvable("Commande inconnue.", "commande_inconnue");
  const resultat = await corpsJson(c, schemaResultatCommandeFinday);
  const utilisateurId = c.get("session").utilisateur_id;
  if (await enregistrerResultat(c.env.DB, utilisateurId, id.data, resultat, c.get("deps").maintenant())) {
    const motif = resultat.etat === "echec" ? resultat.motif : undefined;
    await aviserFinday(c.env, utilisateurId, { t: "finday_commande", id: id.data, etat: resultat.etat, ...(motif ? { motif } : {}) });
  }
  return c.body(null, 204);
});

// --- Coffre de restauration de la sauvegarde en ligne (docs/FINDAY.md §14) ----------------

finday.get("/coffre", async (c) => {
  await clesServeur(c.env.COFFRE_RESTAURATION_CLE);
  return c.json(await etatCoffre(c.env.DB, c.get("session").utilisateur_id));
});

finday.put("/coffre", async (c) => {
  const cles = await clesServeur(c.env.COFFRE_RESTAURATION_CLE);
  const { cle, code } = await corpsJson(c, schemaDepotCoffreFinday);
  const utilisateurId = c.get("session").utilisateur_id;
  // Remplacer la clé remet les essais à 10 : un plafond empêche d'en faire un moyen de tester des codes sans fin.
  await limiter(c, `finday-coffre-depot:${utilisateurId}`, 10, 60 * MINUTE);
  return c.json(await deposerCoffre(c.env.DB, cles, utilisateurId, cle, code, c.get("deps").maintenant()));
});

finday.post("/coffre/ouvrir", async (c) => {
  const cles = await clesServeur(c.env.COFFRE_RESTAURATION_CLE);
  const { code } = await corpsJson(c, schemaOuvertureCoffreFinday);
  const utilisateurId = c.get("session").utilisateur_id;
  // En plus des 10 essais : pas de rafale, une personne qui se trompe a le temps de retrouver son code.
  await limiter(c, `finday-coffre-ouvrir:${utilisateurId}`, 5, 10 * MINUTE);
  const r = await ouvrirCoffre(c.env.DB, cles, utilisateurId, code, c.get("deps").maintenant());
  if (r.ok) {
    const reponse: OuvertureCoffreFinday = { cle: r.cle };
    return c.json(reponse);
  }
  const refusCode: RefusCoffreFinday = {
    erreur: "code_incorrect",
    code: "code_incorrect",
    message:
      r.essaisRestants > 0
        ? `Code incorrect. ${r.essaisRestants === 1 ? "Dernier essai" : `Encore ${r.essaisRestants} essais`} avant que la sauvegarde ne puisse plus être ouverte.`
        : "Code incorrect. 10 essais dépassés : cette sauvegarde ne peut plus être ouverte avec un code.",
    essaisRestants: r.essaisRestants,
  };
  return c.json(refusCode, 403);
});

// Sans le secret aussi : effacer ce que le serveur garde ne doit jamais dépendre de sa configuration.
finday.delete("/coffre", async (c) => {
  await supprimerCoffre(c.env.DB, c.get("session").utilisateur_id);
  return c.body(null, 204);
});
