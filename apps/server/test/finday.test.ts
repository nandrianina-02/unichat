import { describe, expect, it } from "vitest";
import {
  ALERTE_ECRITURES_JOUR_FINDAY,
  BUDGET_OCTETS_FINDAY,
  QUOTA_BLOCS_FINDAY,
  QUOTA_OCTETS_FINDAY,
  type ActionAdmin,
  type UtilisateurFinday,
  type AppareilFindayAdmin,
  type AnnonceFindayAdmin,
  type ConfigFinday,
  type MessageServeur,
  type Moi,
  type ReponseAnnoncesFinday,
  type SuiviCommandeFinday,
  type TableauFinday,
  type VersionsFinday,
} from "@unichat/shared";
import { expirerCommandes, separerAppareil } from "../src/lib/finday";
import { HEURE, identite, preparer } from "./outils";

type Contexte = Awaited<ReturnType<typeof preparer>>;

const json = async <T>(r: Response): Promise<T> => (await r.json()) as T;

async function personne(t: Contexte, prefixe: string) {
  const appareil = await t.connecter(identite(prefixe));
  const pseudo = `${prefixe}_${crypto.randomUUID().slice(0, 8)}`;
  const moi = await json<Moi>(await appareil.appel("/api/moi", { method: "PATCH", json: { pseudo } }));
  return { appareil, id: moi.id };
}

async function equipe() {
  const t = await preparer();
  // La base est partagée entre les tests : les réglages et le tableau sont globaux, on repart de zéro.
  await t.environnement.DB.batch(
    ["finday_reglages", "finday_appareils", "finday_publications", "finday_annonces", "finday_commandes", "finday_blocs", "finday_plantages"].map((table) => t.environnement.DB.prepare(`DELETE FROM ${table}`)),
  );
  const admin = await personne(t, "admin");
  const ana = await personne(t, "ana");
  const bob = await personne(t, "bob");
  t.environnement.ADMINS = admin.id;
  return { t, admin, ana, bob };
}

// Base64 « URL » sans remplissage, comme versBase64.
const BASE64 = "QUJDREVGR0g";

describe("Finday : réveil à la publication d'une version", () => {
  it("n'existe pas sans la bonne clé, répond 204 avec elle", async () => {
    const t = await preparer();
    const publier = (cle?: string) =>
      t.requete("/api/finday-publication", { method: "POST", headers: cle ? { Authorization: `Bearer ${cle}` } : {} });
    expect((await publier("nimporte")).status).toBe(404);
    t.environnement.FINDAY_PUBLICATION_CLE = "cle-ci-essai";
    expect((await publier()).status).toBe(404);
    expect((await publier("mauvaise")).status).toBe(404);
    // Sans compte de service Firebase dans l'environnement de test : rien n'est envoyé, sans erreur.
    expect((await publier("cle-ci-essai")).status).toBe(204);
  });
});

describe("Finday : liste des appareils de l'administration", () => {
  it("montre chaque téléphone Finday avec marque, modèle, compte et notifications", async () => {
    const { t, admin, ana, bob } = await equipe();
    await ana.appareil.appel("/api/finday/appareil", { method: "POST", json: { versionCode: 101, versionNom: "1.0.101", syncWeb: false } });
    // Jeton retiré à la fin : la table est partagée avec les autres fichiers de tests, qui tournent en parallèle.
    const jeton = `jeton-ana-${crypto.randomUUID()}`;
    await ana.appareil.appel("/api/push/fcm", { method: "POST", json: { jeton } });
    // Nom déclaré par le téléphone à la connexion (connexion native) : on le pose directement ici.
    await t.environnement.DB.prepare("UPDATE sessions SET appareil = 'TECNO KL4' WHERE utilisateur_id = ?1").bind(ana.id).run();

    const { appareils } = await json<{ appareils: AppareilFindayAdmin[] }>(await admin.appareil.appel("/api/admin/finday/appareils"));
    const fiche = appareils.find((a) => a.utilisateurId === ana.id);
    expect(fiche).toMatchObject({ marque: "Tecno", modele: "KL4", versionNom: "1.0.101", notifications: true, numeros: [] });
    expect(appareils.some((a) => a.utilisateurId === bob.id)).toBe(false);
    expect((await ana.appareil.appel("/api/admin/finday/appareils")).status).toBe(404);
    await ana.appareil.appel("/api/push/fcm", { method: "DELETE", json: { jeton } });
  });

  it("sépare la marque du modèle", () => {
    expect(separerAppareil("Samsung SM-A065F")).toEqual({ marque: "Samsung", modele: "SM-A065F" });
    expect(separerAppareil("HMD Global Nokia 6.1 Plus")).toEqual({ marque: "HMD Global", modele: "Nokia 6.1 Plus" });
    expect(separerAppareil("ZTE Z2359")).toEqual({ marque: "ZTE", modele: "Z2359" });
    expect(separerAppareil("Pixel")).toEqual({ marque: "Pixel", modele: "" });
  });
});

describe("Finday : liste des utilisateurs de l'administration", () => {
  it("montre les comptes dont un appareil Finday s'est signalé, avec leur version", async () => {
    const { admin, ana, bob } = await equipe();
    await ana.appareil.appel("/api/finday/appareil", { method: "POST", json: { versionCode: 44, versionNom: "1.0.44", syncWeb: true } });
    const { utilisateurs } = await json<{ utilisateurs: UtilisateurFinday[] }>(await admin.appareil.appel("/api/admin/finday/utilisateurs"));
    const fiche = utilisateurs.find((u) => u.id === ana.id);
    expect(fiche).toMatchObject({ versionCode: 44, versionNom: "1.0.44", syncWeb: true, appareils: 1 });
    expect(utilisateurs.some((u) => u.id === bob.id)).toBe(false);
    expect((await ana.appareil.appel("/api/admin/finday/utilisateurs")).status).toBe(404);
  });
});

describe("Finday : configuration et appareils", () => {
  it("donne les valeurs par défaut, puis celles de l'administration", async () => {
    const { admin, ana } = await equipe();
    expect(await json<ConfigFinday>(await ana.appareil.appel("/api/finday/config"))).toEqual({
      versionMin: 0,
      messagerieInternet: true,
      syncWeb: true,
    });
    const r = await admin.appareil.appel("/api/admin/finday/reglages", { method: "PUT", json: { versionMin: 12, messagerieInternet: false } });
    expect(r.status).toBe(200);
    expect(await json<ConfigFinday>(await ana.appareil.appel("/api/finday/config"))).toEqual({
      versionMin: 12,
      messagerieInternet: false,
      syncWeb: true,
    });
  });

  it("refuse un appel sans session", async () => {
    const t = await preparer();
    expect((await t.requete("/api/finday/config")).status).toBe(401);
  });

  it("n'écrit l'appareil que si une valeur change ou après 12 h", async () => {
    const { t, ana } = await equipe();
    const rapport = (v: Partial<{ versionCode: number; versionNom: string; syncWeb: boolean }> = {}) =>
      ana.appareil.appel("/api/finday/appareil", { method: "POST", json: { versionCode: 5, versionNom: "1.0.5", syncWeb: false, ...v } });
    const vuLe = async () =>
      (await t.environnement.DB.prepare("SELECT vu_le FROM finday_appareils WHERE utilisateur_id = ?1").bind(ana.id).first<{ vu_le: number }>())!.vu_le;

    expect((await rapport()).status).toBe(204);
    const premier = await vuLe();
    t.avancer(HEURE);
    expect((await rapport()).status).toBe(204);
    expect(await vuLe()).toBe(premier);
    t.avancer(HEURE);
    await rapport({ syncWeb: true });
    expect(await vuLe()).toBeGreaterThan(premier);
    const deuxieme = await vuLe();
    t.avancer(13 * HEURE);
    await rapport({ syncWeb: true });
    expect(await vuLe()).toBeGreaterThan(deuxieme);
  });

  it("rejette un rapport mal formé", async () => {
    const { ana } = await equipe();
    const r = await ana.appareil.appel("/api/finday/appareil", { method: "POST", json: { versionCode: "x", versionNom: "", syncWeb: 1 } });
    expect(r.status).toBe(400);
  });
});

describe("Finday : administration", () => {
  it("refuse l'espace à un compte ordinaire, comme une adresse inconnue", async () => {
    const { ana } = await equipe();
    for (const chemin of ["/tableau", "/annonces", "/versions"]) {
      expect((await ana.appareil.appel(`/api/admin/finday${chemin}`)).status).toBe(404);
    }
    expect((await ana.appareil.appel("/api/admin/finday/reglages", { method: "PUT", json: { syncWeb: false } })).status).toBe(404);
    expect((await ana.appareil.appel("/api/admin/finday/annonces", { method: "POST", json: { texte: { fr: "x" }, notifier: false } })).status).toBe(404);
  });

  it("publie une annonce visible par tous, la retire, et trace chaque modification", async () => {
    const { admin, ana } = await equipe();
    const r = await admin.appareil.appel("/api/admin/finday/annonces", {
      method: "POST",
      json: { texte: { fr: "Nouvelle version", en: "New version" }, lien: "https://exemple.org/maj", notifier: true },
    });
    expect(r.status).toBe(201);
    const annonce = await json<AnnonceFindayAdmin>(r);
    expect(annonce.cible).toBeNull();

    const vues = await json<ReponseAnnoncesFinday>(await ana.appareil.appel("/api/finday/annonces"));
    expect(vues.annonces).toHaveLength(1);
    expect(vues.annonces[0]).toMatchObject({ id: annonce.id, texte: { fr: "Nouvelle version", en: "New version" }, lien: "https://exemple.org/maj" });

    expect((await admin.appareil.appel(`/api/admin/finday/annonces/${annonce.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await admin.appareil.appel(`/api/admin/finday/annonces/${annonce.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await json<ReponseAnnoncesFinday>(await ana.appareil.appel("/api/finday/annonces"))).annonces).toHaveLength(0);
    const toutes = await json<{ annonces: AnnonceFindayAdmin[] }>(await admin.appareil.appel("/api/admin/finday/annonces"));
    expect(toutes.annonces[0]?.retireeLe).not.toBeNull();

    const journal = await json<{ actions: ActionAdmin[] }>(await admin.appareil.appel("/api/admin/journal"));
    const actions = journal.actions.filter((a) => a.cibleType === "finday").map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["finday_annonce", "finday_annonce_retiree"]));
  });

  it("une annonce ciblée n'est visible que du compte visé, et la cible doit exister", async () => {
    const { admin, ana, bob } = await equipe();
    const inconnue = await admin.appareil.appel("/api/admin/finday/annonces", {
      method: "POST",
      json: { texte: { fr: "Pour personne" }, cible: "compte-absent", notifier: false },
    });
    expect(inconnue.status).toBe(404);

    const r = await admin.appareil.appel("/api/admin/finday/annonces", {
      method: "POST",
      json: { texte: { fr: "Pour Ana" }, cible: ana.id, notifier: true },
    });
    expect(r.status).toBe(201);
    expect((await json<AnnonceFindayAdmin>(r)).cible?.id).toBe(ana.id);
    expect((await json<ReponseAnnoncesFinday>(await ana.appareil.appel("/api/finday/annonces"))).annonces).toHaveLength(1);
    expect((await json<ReponseAnnoncesFinday>(await bob.appareil.appel("/api/finday/annonces"))).annonces).toHaveLength(0);
  });

  it("n'affiche plus une annonce de plus de 90 jours", async () => {
    const { t, admin } = await equipe();
    await admin.appareil.appel("/api/admin/finday/annonces", { method: "POST", json: { texte: { fr: "Ancienne" }, notifier: false } });
    t.avancer(91 * 24 * HEURE);
    // Les sessions ont expiré avec le temps : une nouvelle connexion lit les annonces.
    const nouveau = await t.connecter(identite("tard"));
    expect((await json<ReponseAnnoncesFinday>(await nouveau.appel("/api/finday/annonces"))).annonces).toHaveLength(0);
  });

  it("valide l'annonce et les réglages", async () => {
    const { admin } = await equipe();
    const mauvais = (corps: unknown) => admin.appareil.appel("/api/admin/finday/annonces", { method: "POST", json: corps });
    expect((await mauvais({ texte: { fr: "" }, notifier: false })).status).toBe(400);
    expect((await mauvais({ texte: { fr: "x" }, lien: "http://non-securise.org", notifier: false })).status).toBe(400);
    expect((await mauvais({ texte: { fr: "x" }, versionMin: 9, versionMax: 3, notifier: false })).status).toBe(400);
    expect((await admin.appareil.appel("/api/admin/finday/reglages", { method: "PUT", json: { inconnu: true } })).status).toBe(400);
  });

  it("tableau et versions : réponses sans erreur, version publiée nulle si GitHub ne répond pas", async () => {
    const { admin, ana } = await equipe();
    await ana.appareil.appel("/api/finday/appareil", { method: "POST", json: { versionCode: 7, versionNom: "1.0.7", syncWeb: true } });
    const tableau = await json<TableauFinday>(await admin.appareil.appel("/api/admin/finday/tableau"));
    expect(tableau.appareilsActifs).toBe(1);
    expect(tableau.comptes).toBe(1);
    expect(tableau.comptesSyncWeb).toBe(1);
    expect(tableau.versions).toEqual([{ code: 7, nom: "1.0.7", nombre: 1 }]);
    expect(tableau.commandes).toEqual({ attente: 0, faite: 0, echec: 0, expiree: 0 });
    expect(tableau.periode).toBe("30j");
    // Rapport sans jeton de réveil : signalé comme tel.
    expect(tableau.appareilsSansReveil).toBe(1);
    const versions = await json<VersionsFinday>(await admin.appareil.appel("/api/admin/finday/versions"));
    expect(versions).toEqual({ derniere: null, versionMin: 0, historique: [] });
  });

  it("limite les chiffres à la période choisie", async () => {
    const { t, admin, ana } = await equipe();
    await ana.appareil.appel("/api/finday/appareil", { method: "POST", json: { versionCode: 7, versionNom: "1.0.7", syncWeb: false } });
    await t.environnement.DB.prepare("UPDATE finday_appareils SET vu_le = ?1").bind(Date.now() - 3 * 24 * HEURE).run();
    const sur = async (periode: string) => json<TableauFinday>(await admin.appareil.appel(`/api/admin/finday/tableau?periode=${periode}`));
    expect((await sur("24h")).appareilsActifs).toBe(0);
    expect((await sur("7j")).appareilsActifs).toBe(1);
    // Période inconnue : 30 jours.
    expect((await sur("n-importe")).periode).toBe("30j");
  });

  it("applique les seuils d'alerte réglés et passe par l'avertissement", async () => {
    const { t, admin, ana } = await equipe();
    const DB = t.environnement.DB;
    await DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 799)
       INSERT INTO finday_blocs (utilisateur_id, type, bloc, donnees, taille, maj_le) SELECT ?1, 'sms', 'b' || i, ?2, 1, ?3 FROM n`,
    )
      .bind(ana.id, BASE64, Date.now())
      .run();
    expect((await admin.appareil.appel("/api/admin/finday/reglages", { method: "PUT", json: { seuilEcritures: 999 } })).status).toBe(400);
    expect((await admin.appareil.appel("/api/admin/finday/reglages", { method: "PUT", json: { seuilEcritures: 1000, seuilStockage: 50 } })).status).toBe(200);
    const { quotas } = await json<TableauFinday>(await admin.appareil.appel("/api/admin/finday/tableau"));
    expect(quotas).toMatchObject({ seuilEcritures: 1000, seuilStockage: 50, ecritures24h: 800, niveauEcritures: "avertissement", niveauStockage: "normal", alerteEcritures: false });
    // La configuration lue par les téléphones n'expose pas les seuils.
    const config = await json<ConfigFinday>(await ana.appareil.appel("/api/finday/config"));
    expect(Object.keys(config).sort()).toEqual(["messagerieInternet", "syncWeb", "versionMin"]);
  });

  it("rassemble l'activité récente sans aucun contenu", async () => {
    const { t, admin, ana } = await equipe();
    const DB = t.environnement.DB;
    const maintenant = Date.now();
    await ana.appareil.appel("/api/finday/appareil", { method: "POST", json: { versionCode: 7, versionNom: "1.0.7", syncWeb: true } });
    await DB.batch([
      DB.prepare("INSERT INTO finday_blocs (utilisateur_id, type, bloc, donnees, taille, maj_le) VALUES (?1, 'sms', 'index', ?2, 10, ?3)").bind(ana.id, BASE64, maintenant),
      DB.prepare("INSERT INTO finday_commandes (id, utilisateur_id, donnees, etat, cree_le, traitee_le) VALUES ('c1', ?1, ?2, 'echec', ?3, ?3)").bind(ana.id, BASE64, maintenant - HEURE),
      DB.prepare("INSERT INTO finday_publications (version_code, version_nom, publiee_le, source) VALUES (7, '1.0.7', ?1, 'ci')").bind(maintenant - 2 * HEURE),
    ]);
    const { evenements } = await json<{ evenements: { type: string; statut: string; compteId: string | null }[] }>(
      await admin.appareil.appel("/api/admin/finday/activite?periode=24h"),
    );
    const types = evenements.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["synchronisation", "commande", "publication", "appareil"]));
    expect(evenements.find((e) => e.type === "commande")).toMatchObject({ statut: "erreur", compteId: ana.id });
    expect(JSON.stringify(evenements)).not.toContain(BASE64);
    expect((await ana.appareil.appel("/api/admin/finday/activite")).status).toBe(404);

    const { historique } = await json<VersionsFinday>(await admin.appareil.appel("/api/admin/finday/versions"));
    expect(historique).toEqual([expect.objectContaining({ versionCode: 7, source: "ci", appareils: 1 })]);
  });
});

describe("Finday : alerte de quotas", () => {
  it("rapporte le stockage au budget, les plus gros comptes et les blocs écrits en 24 h", async () => {
    const { t, admin, ana, bob } = await equipe();
    const DB = t.environnement.DB;
    const maintenant = Date.now();
    const bloc = (id: string, nom: string, taille: number, majLe: number) =>
      DB.prepare("INSERT INTO finday_blocs (utilisateur_id, type, bloc, donnees, taille, maj_le) VALUES (?1, 'sms', ?2, ?3, ?4, ?5)").bind(id, nom, BASE64, taille, majLe);
    await DB.batch([
      bloc(ana.id, "index", 3000, maintenant),
      bloc(ana.id, "a-202601", 1000, maintenant - 2 * 24 * HEURE),
      bloc(bob.id, "index", 500, maintenant - HEURE),
    ]);
    const { quotas, octets } = await json<TableauFinday>(await admin.appareil.appel("/api/admin/finday/tableau"));
    expect(octets).toBe(4500);
    expect(quotas.budgetOctets).toBe(BUDGET_OCTETS_FINDAY);
    expect(quotas.partStockage).toBeCloseTo(4500 / BUDGET_OCTETS_FINDAY, 12);
    expect(quotas.ecritures24h).toBe(2);
    expect(quotas.grosComptes.map((g) => [g.id, g.octets, g.blocs])).toEqual([
      [ana.id, 4000, 2],
      [bob.id, 500, 1],
    ]);
    expect(quotas.grosComptes[0]?.nom).toBeTruthy();
    expect(quotas.alerteStockage).toBe(false);
    expect(quotas.alerteEcritures).toBe(false);
  });

  it("lève l'alerte de stockage au-delà de 80 % du budget", async () => {
    const { t, admin, ana } = await equipe();
    await t.environnement.DB
      .prepare("INSERT INTO finday_blocs (utilisateur_id, type, bloc, donnees, taille, maj_le) VALUES (?1, 'sms', 'index', ?2, ?3, ?4)")
      .bind(ana.id, BASE64, Math.ceil(BUDGET_OCTETS_FINDAY * 0.81), Date.now() - 3 * 24 * HEURE)
      .run();
    const { quotas } = await json<TableauFinday>(await admin.appareil.appel("/api/admin/finday/tableau"));
    expect(quotas.alerteStockage).toBe(true);
    expect(quotas.ecritures24h).toBe(0);
  });

  it("lève l'alerte d'écritures au-delà de 50 000 blocs touchés par jour", async () => {
    const { t, admin, ana } = await equipe();
    const DB = t.environnement.DB;
    // Le quota par compte (3 000 blocs) ne s'applique qu'à l'API : une seule requête récursive atteint le seuil sans 50 000 allers-retours.
    await DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
       INSERT INTO finday_blocs (utilisateur_id, type, bloc, donnees, taille, maj_le) SELECT ?2, 'sms', 'b' || i, ?3, 1, ?4 FROM n`,
    )
      .bind(ALERTE_ECRITURES_JOUR_FINDAY, ana.id, BASE64, Date.now())
      .run();
    const { quotas } = await json<TableauFinday>(await admin.appareil.appel("/api/admin/finday/tableau"));
    expect(quotas.ecritures24h).toBe(ALERTE_ECRITURES_JOUR_FINDAY + 1);
    expect(quotas.alerteEcritures).toBe(true);
    expect(quotas.alerteStockage).toBe(false);
    // 50 000 lignes : quelques secondes seul, davantage quand tous les fichiers de tests tournent ensemble.
  }, 60_000);
});

describe("Finday : copies chiffrées", () => {
  const depot = (p: { appareil: { appel: (c: string, i?: RequestInit & { json?: unknown }) => Promise<Response> } }, chemin: string, donnees = BASE64) =>
    p.appareil.appel(`/api/finday/sync/${chemin}`, { method: "PUT", json: { donnees } });

  it("dépose, liste, relit, supprime, efface tout", async () => {
    const { ana, bob } = await equipe();
    const r = await depot(ana, "sms/index");
    expect(r.status).toBe(200);
    expect((await json<{ majLe: number }>(r)).majLe).toBeGreaterThan(0);
    await depot(ana, "appels/202412");

    const liste = await json<{ blocs: { type: string; bloc: string; taille: number }[] }>(await ana.appareil.appel("/api/finday/sync?type=sms&depuis=0"));
    expect(liste.blocs).toEqual([expect.objectContaining({ type: "sms", bloc: "index", taille: BASE64.length })]);
    expect(JSON.stringify(liste)).not.toContain(BASE64);
    expect((await json<{ blocs: unknown[] }>(await ana.appareil.appel("/api/finday/sync"))).blocs).toHaveLength(2);

    expect(await json<{ donnees: string }>(await ana.appareil.appel("/api/finday/sync/sms/index"))).toMatchObject({ donnees: BASE64 });
    // Les copies d'un compte restent à lui.
    expect((await bob.appareil.appel("/api/finday/sync/sms/index")).status).toBe(404);

    expect((await ana.appareil.appel("/api/finday/sync/sms/index", { method: "DELETE" })).status).toBe(204);
    expect((await ana.appareil.appel("/api/finday/sync/sms/index")).status).toBe(404);
    expect((await ana.appareil.appel("/api/finday/sync", { method: "DELETE" })).status).toBe(204);
    expect((await json<{ blocs: unknown[] }>(await ana.appareil.appel("/api/finday/sync"))).blocs).toHaveLength(0);
  });

  it("ne réécrit pas un bloc dont le contenu n'a pas changé", async () => {
    const { t, ana } = await equipe();
    const premier = (await json<{ majLe: number }>(await depot(ana, "sms/index"))).majLe;
    t.avancer(HEURE);
    expect((await json<{ majLe: number }>(await depot(ana, "sms/index"))).majLe).toBe(premier);
    t.avancer(HEURE);
    expect((await json<{ majLe: number }>(await depot(ana, "sms/index", "QUJD"))).majLe).toBeGreaterThan(premier);
  });

  it("accepte les blocs de photos, d'appareil (SIM, capacités), d'images de MMS et de SMS programmés", async () => {
    const { ana } = await equipe();
    expect((await depot(ana, "photos/0")).status).toBe(200);
    expect((await depot(ana, "appareil/sim")).status).toBe(200);
    expect((await depot(ana, "appareil/capacites")).status).toBe(200);
    expect((await depot(ana, "pieces/m123-0")).status).toBe(200);
    expect((await depot(ana, "sms/programmes")).status).toBe(200);
    const liste = await (await ana.appareil.appel("/api/finday/sync?type=pieces")).json<{ blocs: { type: string; bloc: string }[] }>();
    expect(liste.blocs.map((b) => `${b.type}/${b.bloc}`)).toEqual(["pieces/m123-0"]);
  });

  it("refuse un type, un nom de bloc ou un contenu invalide", async () => {
    const { ana } = await equipe();
    expect((await depot(ana, "inconnu/index")).status).toBe(400);
    expect((await depot(ana, "sms/un.bloc")).status).toBe(400);
    expect((await depot(ana, "sms/index", "pas du base64 !")).status).toBe(400);
  });

  it("applique le quota de 3 000 blocs (413 quota_finday), sans bloquer le remplacement d'un bloc existant", async () => {
    const { t, ana } = await equipe();
    await t.environnement.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
       INSERT INTO finday_blocs (utilisateur_id, type, bloc, donnees, taille, maj_le) SELECT ?1, 'contacts', 'b' || i, 'QUJD', 4, 1 FROM n`,
    )
      .bind(ana.id, QUOTA_BLOCS_FINDAY)
      .run();
    const r = await depot(ana, "sms/nouveau");
    expect(r.status).toBe(413);
    expect((await json<{ erreur: string }>(r)).erreur).toBe("quota_finday");
    expect((await depot(ana, "contacts/b1", "QUJDRA")).status).toBe(200);
  });

  it("applique le quota de 40 Mio (413 quota_finday)", async () => {
    const { t, ana } = await equipe();
    await t.environnement.DB.prepare("INSERT INTO finday_blocs (utilisateur_id, type, bloc, donnees, taille, maj_le) VALUES (?1, 'appels', 'gros', 'QUJD', ?2, 1)")
      .bind(ana.id, QUOTA_OCTETS_FINDAY - 2)
      .run();
    const r = await depot(ana, "sms/index");
    expect(r.status).toBe(413);
    expect((await json<{ erreur: string }>(r)).erreur).toBe("quota_finday");
  });

  it("coupée par l'administration : PUT /sync répond 503, la lecture et l'effacement restent possibles", async () => {
    const { admin, ana } = await equipe();
    await depot(ana, "sms/index");
    await admin.appareil.appel("/api/admin/finday/reglages", { method: "PUT", json: { syncWeb: false } });
    const r = await depot(ana, "sms/autre");
    expect(r.status).toBe(503);
    expect((await json<{ erreur: string }>(r)).erreur).toBe("finday_sync_coupee");
    expect((await ana.appareil.appel("/api/finday/sync/sms/index")).status).toBe(200);
    expect((await ana.appareil.appel("/api/finday/sync", { method: "DELETE" })).status).toBe(204);
  });
});

describe("Finday : commandes d'envoi", () => {
  const nouvelle = (p: { appareil: { appel: (c: string, i?: RequestInit & { json?: unknown }) => Promise<Response> } }, id = crypto.randomUUID()) =>
    p.appareil.appel("/api/finday/commandes", { method: "POST", json: { id, donnees: BASE64 } }).then((r) => ({ r, id }));

  it("crée, liste, suit et clôture une commande", async () => {
    const { ana, bob } = await equipe();
    const { r, id } = await nouvelle(ana);
    expect(r.status).toBe(201);

    const liste = await json<{ commandes: { id: string; donnees: string; creeLe: number }[] }>(await ana.appareil.appel("/api/finday/commandes"));
    expect(liste.commandes).toEqual([expect.objectContaining({ id, donnees: BASE64 })]);
    expect((await json<{ commandes: unknown[] }>(await bob.appareil.appel("/api/finday/commandes"))).commandes).toHaveLength(0);
    expect((await bob.appareil.appel(`/api/finday/commandes/${id}`)).status).toBe(404);
    expect((await bob.appareil.appel(`/api/finday/commandes/${id}`, { method: "POST", json: { etat: "faite" } })).status).toBe(404);

    expect((await json<SuiviCommandeFinday>(await ana.appareil.appel(`/api/finday/commandes/${id}`))).etat).toBe("attente");
    expect((await ana.appareil.appel(`/api/finday/commandes/${id}`, { method: "POST", json: { etat: "faite" } })).status).toBe(204);
    const suivi = await json<SuiviCommandeFinday>(await ana.appareil.appel(`/api/finday/commandes/${id}`));
    expect(suivi.etat).toBe("faite");
    expect(suivi.traiteeLe).not.toBeNull();
    // Rejeu du même résultat accepté, résultat contraire refusé, commande plus listée.
    expect((await ana.appareil.appel(`/api/finday/commandes/${id}`, { method: "POST", json: { etat: "faite" } })).status).toBe(204);
    expect((await ana.appareil.appel(`/api/finday/commandes/${id}`, { method: "POST", json: { etat: "echec" } })).status).toBe(409);
    expect((await json<{ commandes: unknown[] }>(await ana.appareil.appel("/api/finday/commandes"))).commandes).toHaveLength(0);
  });

  it("refuse un identifiant déjà pris et un contenu invalide", async () => {
    const { ana, bob } = await equipe();
    const { id } = await nouvelle(ana);
    expect((await nouvelle(bob, id)).r.status).toBe(409);
    expect((await ana.appareil.appel("/api/finday/commandes", { method: "POST", json: { id: "pas-un-uuid", donnees: BASE64 } })).status).toBe(400);
  });

  it("une commande de plus de 24 h n'est plus listée, apparaît expirée, puis la tâche planifiée la clôt", async () => {
    const { t, ana } = await equipe();
    const { id } = await nouvelle(ana);
    t.avancer(25 * HEURE);
    const lire = (chemin: string) => t.environnement.DB.prepare(chemin).bind(id).first<{ etat: string }>();
    expect((await lire("SELECT etat FROM finday_commandes WHERE id = ?1"))?.etat).toBe("attente");
    await expirerCommandes(t.environnement.DB, t.maintenant());
    expect((await lire("SELECT etat FROM finday_commandes WHERE id = ?1"))?.etat).toBe("expiree");
  });

  it("côté API, une commande périmée est déjà vue comme expirée et ne se clôt plus", async () => {
    const { t, ana } = await equipe();
    const { id } = await nouvelle(ana);
    t.avancer(23 * HEURE);
    expect((await json<{ commandes: unknown[] }>(await ana.appareil.appel("/api/finday/commandes"))).commandes).toHaveLength(1);
    t.avancer(2 * HEURE);
    expect((await json<{ commandes: unknown[] }>(await ana.appareil.appel("/api/finday/commandes"))).commandes).toHaveLength(0);
    expect((await json<SuiviCommandeFinday>(await ana.appareil.appel(`/api/finday/commandes/${id}`))).etat).toBe("expiree");
    expect((await ana.appareil.appel(`/api/finday/commandes/${id}`, { method: "POST", json: { etat: "faite" } })).status).toBe(409);
  });

  it("coupée par l'administration : POST /commandes répond 503", async () => {
    const { admin, ana } = await equipe();
    await admin.appareil.appel("/api/admin/finday/reglages", { method: "PUT", json: { syncWeb: false } });
    const { r } = await nouvelle(ana);
    expect(r.status).toBe(503);
    expect((await json<{ erreur: string }>(r)).erreur).toBe("finday_sync_coupee");
  });
});

describe("Finday : avis temps réel et motif d'échec", () => {
  const depot = (p: { appareil: { appel: (c: string, i?: RequestInit & { json?: unknown }) => Promise<Response> } }, chemin: string, donnees = BASE64) =>
    p.appareil.appel(`/api/finday/sync/${chemin}`, { method: "PUT", json: { donnees } });
  const nouvelle = (p: { appareil: { appel: (c: string, i?: RequestInit & { json?: unknown }) => Promise<Response> } }, id = crypto.randomUUID()) =>
    p.appareil.appel("/api/finday/commandes", { method: "POST", json: { id, donnees: BASE64 } }).then((r) => ({ r, id }));
  const estBloc = (m: MessageServeur): m is Extract<MessageServeur, { t: "finday_bloc" }> => m.t === "finday_bloc";
  const estCommande = (m: MessageServeur): m is Extract<MessageServeur, { t: "finday_commande" }> => m.t === "finday_commande";
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function pageFinday(p: { appareil: Awaited<ReturnType<Contexte["connecter"]>> }) {
    const c = await p.appareil.tempsReel(undefined, "/api/temps-reel?finday=1");
    if (c.refus !== null) throw new Error(`connexion refusée : ${c.refus}`);
    return c;
  }

  it("avise la page Finday d'un bloc déposé, retiré, puis de l'effacement complet ; pas d'avis sans changement", async () => {
    const { ana } = await equipe();
    const page = await pageFinday(ana);
    await depot(ana, "sms/index");
    const depose = await page.attendre(estBloc);
    expect(depose).toMatchObject({ type: "sms", bloc: "index" });
    expect(depose.majLe).toBeGreaterThan(0);

    // Même contenu : aucun avis.
    await depot(ana, "sms/index");
    await pause(150);
    expect(page.recus.filter(estBloc)).toHaveLength(1);

    await ana.appareil.appel("/api/finday/sync/sms/index", { method: "DELETE" });
    await page.attendre((m): m is Extract<MessageServeur, { t: "finday_bloc" }> => estBloc(m) && m.majLe === null && m.bloc === "index");
    await ana.appareil.appel("/api/finday/sync", { method: "DELETE" });
    await page.attendre((m): m is Extract<MessageServeur, { t: "finday_bloc" }> => estBloc(m) && m.type === null && m.bloc === null);
    // Le contenu des blocs ne voyage jamais dans un avis.
    expect(JSON.stringify(page.recus)).not.toContain(BASE64);
  });

  it("la connexion Finday seul ne reçoit ni le journal ni les avis des autres comptes ; une connexion pleine ne reçoit pas les avis", async () => {
    const { ana, bob } = await equipe();
    const page = await pageFinday(ana);
    const pleine = await ana.appareil.tempsReel();
    if (pleine.refus !== null) throw new Error("connexion refusée");
    pleine.envoyer({ t: "bonjour", depuis: null });
    await pleine.attendre((m): m is Extract<MessageServeur, { t: "lot" }> => m.t === "lot");
    page.envoyer({ t: "bonjour", depuis: null });
    await depot(bob, "sms/index");
    await depot(ana, "appels/202412");
    await page.attendre(estBloc);
    await pause(150);
    expect(page.recus.every((m) => m.t === "finday_bloc")).toBe(true);
    expect(page.recus).toHaveLength(1);
    expect(pleine.recus.some((m) => m.t.startsWith("finday_"))).toBe(false);
  });

  it("rend le motif d'un échec, l'annonce à la page, et refuse un motif inconnu ou accolé à une réussite", async () => {
    const { ana } = await equipe();
    const page = await pageFinday(ana);
    const { id } = await nouvelle(ana);
    expect((await ana.appareil.appel(`/api/finday/commandes/${id}`, { method: "POST", json: { etat: "echec", motif: "inconnu" } })).status).toBe(400);
    expect((await ana.appareil.appel(`/api/finday/commandes/${id}`, { method: "POST", json: { etat: "faite", motif: "role" } })).status).toBe(400);
    expect((await ana.appareil.appel(`/api/finday/commandes/${id}`, { method: "POST", json: { etat: "echec", motif: "role" } })).status).toBe(204);
    const suivi = await json<SuiviCommandeFinday>(await ana.appareil.appel(`/api/finday/commandes/${id}`));
    expect(suivi).toMatchObject({ etat: "echec", motif: "role" });
    expect(await page.attendre(estCommande)).toMatchObject({ id, etat: "echec", motif: "role" });

    // Ancien Finday : résultat sans motif, toujours accepté.
    const autre = await nouvelle(ana);
    expect((await ana.appareil.appel(`/api/finday/commandes/${autre.id}`, { method: "POST", json: { etat: "faite" } })).status).toBe(204);
    const fait = await page.attendre((m): m is Extract<MessageServeur, { t: "finday_commande" }> => estCommande(m) && m.id === autre.id);
    expect(fait.motif).toBeUndefined();
    expect((await json<SuiviCommandeFinday>(await ana.appareil.appel(`/api/finday/commandes/${autre.id}`))).motif).toBeNull();
  });

  it("une commande avise aussitôt les connexions pleines du compte (Finday ouverte), ni les pages Finday seul ni les autres comptes", async () => {
    const { ana, bob } = await equipe();
    const page = await pageFinday(ana);
    const telephone = await ana.appareil.tempsReel();
    const autreCompte = await bob.appareil.tempsReel();
    if (telephone.refus !== null || autreCompte.refus !== null) throw new Error("connexion refusée");
    const { r } = await nouvelle(ana);
    expect(r.status).toBe(201);
    const avis = await telephone.attendre((m): m is Extract<MessageServeur, { t: "finday_attente" }> => m.t === "finday_attente");
    // Aucun contenu : ni identifiant ni données de la commande.
    expect(avis).toEqual({ t: "finday_attente" });
    await pause(150);
    expect(page.recus.some((m) => m.t === "finday_attente")).toBe(false);
    expect(autreCompte.recus.some((m) => m.t === "finday_attente")).toBe(false);
  });

  it("fermer une page Finday seul ne date pas « vu à » : elle ne compte pas dans la présence", async () => {
    const { ana } = await equipe();
    const page = await pageFinday(ana);
    page.ws.close(1000);
    await page.fermeture;
    await pause(150);
    const pleine = await ana.appareil.tempsReel();
    if (pleine.refus !== null) throw new Error("connexion refusée");
    pleine.envoyer({ t: "presence", de: ana.id });
    const presence = await pleine.attendre((m): m is Extract<MessageServeur, { t: "presence" }> => m.t === "presence" && m.de === ana.id);
    expect(presence.vuLe).toBeNull();
  });
});
