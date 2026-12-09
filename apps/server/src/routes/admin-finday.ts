import { Hono, type Context } from "hono";
import { schemaNouvelleAnnonceFinday, schemaPeriodeFinday, schemaReglagesFinday, type VersionsFinday } from "@unichat/shared";
import { tracer, type Trace } from "../lib/admin";
import { refus } from "../lib/erreurs";
import {
  activiteFinday,
  annoncesAdmin,
  appareilsFinday,
  creerAnnonce,
  derniereVersion,
  ecrireReglages,
  historiquePublications,
  lireConfig,
  noterPublication,
  notifierAnnonce,
  plantagesAdmin,
  retirerAnnonce,
  tableauFinday,
  utilisateursFinday,
} from "../lib/finday";
import type { AppEnv } from "../types";
import { corpsJson } from "./outils";

/**
 * Espace Finday de l'administration. Monté sous /api/admin : la session et le
 * droit d'administration sont déjà vérifiés par le routeur parent.
 */
export const adminFinday = new Hono<AppEnv>();

async function administrateur(c: Context<AppEnv>): Promise<Trace["admin"]> {
  const id = c.get("session").utilisateur_id;
  const ligne = await c.env.DB.prepare("SELECT nom FROM utilisateurs WHERE id = ?1").bind(id).first<{ nom: string }>();
  return { id, nom: ligne?.nom ?? "Administration" };
}

// Période inconnue ou absente : 30 jours (schemaPeriodeFinday retombe sur cette valeur).
adminFinday.get("/tableau", async (c) =>
  c.json(await tableauFinday(c.env.DB, c.get("deps").maintenant(), schemaPeriodeFinday.parse(c.req.query("periode")))),
);

adminFinday.get("/activite", async (c) =>
  c.json({ evenements: await activiteFinday(c.env.DB, c.get("deps").maintenant(), schemaPeriodeFinday.parse(c.req.query("periode"))) }),
);

adminFinday.get("/utilisateurs", async (c) => c.json({ utilisateurs: await utilisateursFinday(c.env.DB) }));

adminFinday.get("/appareils", async (c) => c.json({ appareils: await appareilsFinday(c.env.DB, c.get("deps").maintenant()) }));

adminFinday.get("/annonces", async (c) => c.json({ annonces: await annoncesAdmin(c.env.DB) }));

adminFinday.post("/annonces", async (c) => {
  const a = await corpsJson(c, schemaNouvelleAnnonceFinday);
  if (a.versionMin !== undefined && a.versionMax !== undefined && a.versionMin > a.versionMax) {
    throw refus.requete("La version minimale dépasse la version maximale.");
  }
  let nomCible: string | null = null;
  if (a.cible) {
    const compte = await c.env.DB.prepare("SELECT nom FROM utilisateurs WHERE id = ?1").bind(a.cible).first<{ nom: string }>();
    if (!compte) throw refus.introuvable("Ce compte n'existe pas.");
    nomCible = compte.nom;
  }
  const { maintenant: horloge, recuperer } = c.get("deps");
  const maintenant = horloge();
  const id = crypto.randomUUID();
  const auteur = await administrateur(c);
  await c.env.DB.batch([
    creerAnnonce(c.env.DB, id, auteur.id, a, maintenant),
    tracer(c.env.DB, {
      admin: auteur,
      action: "finday_annonce",
      cibleType: "finday",
      cibleId: id,
      cibleNom: nomCible ?? "Tous les comptes",
      detail: a.notifier ? "avec notification" : null,
      maintenant,
    }),
  ]);
  if (a.notifier) await notifierAnnonce(c.env, a.cible ?? null, recuperer, maintenant);
  const creee = (await annoncesAdmin(c.env.DB)).find((x) => x.id === id);
  return c.json(creee, 201);
});

adminFinday.delete("/annonces/:id", async (c) => {
  const id = c.req.param("id");
  const maintenant = c.get("deps").maintenant();
  if (!(await retirerAnnonce(c.env.DB, id, maintenant))) throw refus.introuvable("Annonce inconnue ou déjà retirée.");
  await tracer(c.env.DB, {
    admin: await administrateur(c),
    action: "finday_annonce_retiree",
    cibleType: "finday",
    cibleId: id,
    cibleNom: null,
    maintenant,
  }).run();
  return c.body(null, 204);
});

adminFinday.get("/versions", async (c) => {
  const { recuperer, maintenant: horloge } = c.get("deps");
  const maintenant = horloge();
  const derniere = await derniereVersion(recuperer);
  // Sans signalement de la CI, la version publiée est notée la première fois qu'on la lit (date approximative).
  if (derniere) await noterPublication(c.env.DB, derniere, "constatee", maintenant);
  const reponse: VersionsFinday = {
    derniere,
    versionMin: (await lireConfig(c.env.DB)).versionMin,
    historique: await historiquePublications(c.env.DB, maintenant),
  };
  return c.json(reponse);
});

adminFinday.put("/reglages", async (c) => {
  const r = await corpsJson(c, schemaReglagesFinday);
  const maintenant = c.get("deps").maintenant();
  const config = await ecrireReglages(c.env.DB, r, maintenant);
  await tracer(c.env.DB, {
    admin: await administrateur(c),
    action: "finday_reglages",
    cibleType: "finday",
    cibleId: "reglages",
    cibleNom: "Réglages Finday",
    // Valeurs de configuration, rien de personnel.
    detail: JSON.stringify(r),
    maintenant,
  }).run();
  return c.json(config);
});

adminFinday.get("/plantages", async (c) => c.json({ groupes: await plantagesAdmin(c.env.DB, c.get("deps").maintenant()) }));
