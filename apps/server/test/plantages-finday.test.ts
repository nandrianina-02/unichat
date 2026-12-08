import { describe, expect, it } from "vitest";
import { MAX_PLANTAGES_FINDAY, TAILLE_MAX_TRACE_PLANTAGE, type Moi, type ReponsePlantagesFinday } from "@unichat/shared";
import { nettoyerPlantages } from "../src/lib/finday";
import { JOUR, identite, preparer } from "./outils";

const json = async <T>(r: Response): Promise<T> => (await r.json()) as T;

const TRACE = "java.lang.IllegalStateException\n\tat fr.finday.Agent.demarrer(Agent.kt:42)\n\tat fr.finday.Application.onCreate(Application.kt:10)";

function rapport(surcharge: Record<string, unknown> = {}) {
  return {
    id: crypto.randomUUID(),
    date: Date.now(),
    versionCode: 44,
    versionNom: "1.0.44",
    appareil: "Samsung SM-A135F",
    android: 34,
    trace: TRACE,
    ...surcharge,
  };
}

async function preparerPlantages() {
  const t = await preparer();
  // La base est partagée entre les tests : on repart d'une table vide.
  await t.environnement.DB.prepare("DELETE FROM finday_plantages").run();
  const admin = await t.connecter(identite("admin"));
  const moi = await json<Moi>(await admin.appel("/api/moi", { method: "PATCH", json: { pseudo: `admin_${crypto.randomUUID().slice(0, 8)}` } }));
  t.environnement.ADMINS = moi.id;
  const deposer = (corps: unknown, ip?: string) =>
    t.requete("/api/finday-plantages", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(ip ? { "CF-Connecting-IP": ip } : {}) },
      body: JSON.stringify(corps),
    });
  return { t, admin, deposer };
}

describe("Finday : rapports de plantage", () => {
  it("accepte un dépôt sans session et n'enregistre aucune donnée de compte", async () => {
    const { t, deposer } = await preparerPlantages();
    expect((await deposer(rapport())).status).toBe(204);
    const colonnes = (await t.environnement.DB.prepare("SELECT name FROM pragma_table_info('finday_plantages')").all<{ name: string }>()).results.map((c) => c.name);
    expect(colonnes).not.toContain("utilisateur_id");
    expect(colonnes).not.toContain("ip");
    const ligne = await t.environnement.DB.prepare("SELECT empreinte, trace FROM finday_plantages").first<{ empreinte: string; trace: string }>();
    expect(ligne?.empreinte).toMatch(/^[0-9a-f]{64}$/);
    expect(ligne?.trace).toBe(TRACE);
  });

  it("dédoublonne par identifiant", async () => {
    const { t, deposer } = await preparerPlantages();
    const r = rapport();
    expect((await deposer(r)).status).toBe(204);
    expect((await deposer(r)).status).toBe(204);
    const n = await t.environnement.DB.prepare("SELECT COUNT(*) AS n FROM finday_plantages").first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("limite à 20 dépôts par heure et par adresse", async () => {
    const { deposer } = await preparerPlantages();
    for (let i = 0; i < 20; i++) expect((await deposer(rapport(), "adresse-limitee")).status).toBe(204);
    expect((await deposer(rapport(), "adresse-limitee")).status).toBe(429);
    expect((await deposer(rapport(), "autre-adresse")).status).toBe(204);
  });

  it("refuse un corps invalide", async () => {
    const { t, deposer } = await preparerPlantages();
    const invalides = [
      rapport({ trace: "x".repeat(TAILLE_MAX_TRACE_PLANTAGE + 1) }),
      rapport({ trace: "" }),
      rapport({ versionCode: "44" }),
      rapport({ versionCode: 4.5 }),
      rapport({ id: "pas-un-uuid" }),
      rapport({ appareil: "x".repeat(101) }),
      rapport({ compte: "ana" }),
    ];
    for (const corps of invalides) expect((await deposer(corps)).status).toBe(400);
    const brut = await t.requete("/api/finday-plantages", { method: "POST", headers: { "Content-Type": "application/json" }, body: "pas du json" });
    expect(brut.status).toBe(400);
    const n = await t.environnement.DB.prepare("SELECT COUNT(*) AS n FROM finday_plantages").first<{ n: number }>();
    expect(n?.n).toBe(0);
  });

  it("accepte une trace de 16 Kio exactement", async () => {
    const { deposer } = await preparerPlantages();
    expect((await deposer(rapport({ trace: "x".repeat(TAILLE_MAX_TRACE_PLANTAGE) }))).status).toBe(204);
  });

  it("regroupe par empreinte pour l'administration, sur 7 jours, et refuse un non-administrateur", async () => {
    const { t, admin, deposer } = await preparerPlantages();
    const autre = "java.lang.NullPointerException\n\tat fr.finday.Sms.lire(Sms.kt:7)";
    await deposer(rapport());
    await deposer(rapport({ versionCode: 45, versionNom: "1.0.45", appareil: "Google Pixel 7" }));
    await deposer(rapport({ trace: autre }));
    // Un plantage vieux de 8 jours n'entre pas dans le regroupement.
    t.avancer(-8 * JOUR);
    await deposer(rapport({ trace: "vieux" }));
    t.avancer(8 * JOUR);

    const { groupes } = await json<ReponsePlantagesFinday>(await admin.appel("/api/admin/finday/plantages"));
    expect(groupes).toHaveLength(2);
    expect(groupes[0]).toMatchObject({ nombre: 2, versions: [45, 44], appareils: ["Google Pixel 7", "Samsung SM-A135F"], trace: TRACE });
    expect(groupes[1]).toMatchObject({ nombre: 1, trace: autre });

    const ana = await t.connecter(identite("ana"));
    expect((await ana.appel("/api/admin/finday/plantages")).status).toBe(404);
    expect((await t.requete("/api/admin/finday/plantages")).status).toBe(401);
  });

  it("nettoie : 30 jours de conservation et 5 000 lignes au plus", async () => {
    const { t, deposer } = await preparerPlantages();
    await deposer(rapport({ trace: "ancien" }));
    t.avancer(31 * JOUR);
    await deposer(rapport({ trace: "recent" }));
    await nettoyerPlantages(t.environnement.DB, t.maintenant());
    const restes = await t.environnement.DB.prepare("SELECT trace FROM finday_plantages").all<{ trace: string }>();
    expect(restes.results.map((l) => l.trace)).toEqual(["recent"]);

    // Au-delà du plafond, les plus anciens partent.
    const db = t.environnement.DB;
    const base = t.maintenant();
    await db.prepare("DELETE FROM finday_plantages").run();
    const lots: D1PreparedStatement[] = [];
    for (let i = 0; i < MAX_PLANTAGES_FINDAY + 3; i++) {
      lots.push(db.prepare("INSERT INTO finday_plantages (id, recu_le, version_code, version_nom, appareil, android, empreinte, trace) VALUES (?1, ?2, 1, '1', 'a', 30, 'e', 't')").bind(`id-${i}`, base - i));
    }
    for (let i = 0; i < lots.length; i += 500) await db.batch(lots.slice(i, i + 500));
    await nettoyerPlantages(db, base);
    const n = await db.prepare("SELECT COUNT(*) AS n, MIN(recu_le) AS plus_ancien FROM finday_plantages").first<{ n: number; plus_ancien: number }>();
    expect(n?.n).toBe(MAX_PLANTAGES_FINDAY);
    expect(n?.plus_ancien).toBe(base - (MAX_PLANTAGES_FINDAY - 1));
  });
});
