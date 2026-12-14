import { describe, expect, it } from "vitest";
import { codeCoffreFaible, type EtatCoffreFinday, type Moi, type OuvertureCoffreFinday, type RefusCoffreFinday } from "@unichat/shared";
import { env } from "cloudflare:workers";
import { base64url } from "../src/lib/crypto";
import { MINUTE, identite, preparer } from "./outils";

type Contexte = Awaited<ReturnType<typeof preparer>>;

const json = async <T>(r: Response): Promise<T> => (await r.json()) as T;

/** Secret de test, tiré à chaque lancement : 32 octets en base64 standard, comme `openssl rand -base64 32`. */
const SECRET = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));

function cleAleatoire(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** [secret] null : serveur sans secret. */
async function preparerCoffre(secret: string | null = SECRET) {
  const t = await preparer();
  t.environnement.COFFRE_RESTAURATION_CLE = secret ?? undefined;
  const ana = await t.connecter(identite("ana"));
  return { t, ana };
}

type Appareil = Awaited<ReturnType<Contexte["connecter"]>>;

const deposer = (a: Appareil, cle: string, code: string) => a.appel("/api/finday/coffre", { method: "PUT", json: { cle, code } });
const ouvrir = (a: Appareil, code: string) => a.appel("/api/finday/coffre/ouvrir", { method: "POST", json: { code } });
const etat = async (a: Appareil) => json<EtatCoffreFinday>(await a.appel("/api/finday/coffre"));

describe("Finday : coffre de restauration", () => {
  it("dépose une clé puis la rend au bon code", async () => {
    const { ana } = await preparerCoffre();
    expect(await etat(ana)).toEqual({ existe: false, detruit: false, essaisRestants: 0 });

    const cle = cleAleatoire();
    const r = await deposer(ana, cle, "482913");
    expect(r.status).toBe(200);
    expect(await json<EtatCoffreFinday>(r)).toEqual({ existe: true, detruit: false, essaisRestants: 10 });
    expect(await etat(ana)).toEqual({ existe: true, detruit: false, essaisRestants: 10 });

    const o = await ouvrir(ana, "482913");
    expect(o.status).toBe(200);
    expect(await json<OuvertureCoffreFinday>(o)).toEqual({ cle });
  });

  it("ne garde ni la clé ni le code en clair", async () => {
    const { ana } = await preparerCoffre();
    const cle = cleAleatoire();
    await deposer(ana, cle, "482913");
    const moi = await json<Moi>(await ana.appel("/api/moi"));
    const ligne = await env.DB.prepare("SELECT * FROM finday_coffres WHERE utilisateur_id = ?1").bind(moi.id).first<Record<string, unknown>>();
    const texte = JSON.stringify(ligne);
    expect(texte).not.toContain(cle);
    expect(texte).not.toContain("482913");
  });

  it("décompte les mauvais codes, puis remet les essais à 10 après le bon", async () => {
    const { ana } = await preparerCoffre();
    await deposer(ana, cleAleatoire(), "482913");
    const r = await ouvrir(ana, "000001");
    expect(r.status).toBe(403);
    const refus = await json<RefusCoffreFinday>(r);
    expect(refus.erreur).toBe("code_incorrect");
    expect(refus.essaisRestants).toBe(9);
    expect(refus.message).toContain("9");
    await ouvrir(ana, "000002");
    expect((await etat(ana)).essaisRestants).toBe(8);
    expect((await ouvrir(ana, "482913")).status).toBe(200);
    expect((await etat(ana)).essaisRestants).toBe(10);
  });

  it("détruit la clé au dixième mauvais code, définitivement", async () => {
    const { t, ana } = await preparerCoffre();
    await deposer(ana, cleAleatoire(), "482913");
    const restes: number[] = [];
    for (let i = 0; i < 10; i++) {
      // Au-delà de 5 essais par 10 minutes, la limitation de fréquence répond 429 : on laisse passer le temps.
      if (i === 5) t.avancer(11 * MINUTE);
      const r = await ouvrir(ana, String(100000 + i));
      expect(r.status).toBe(403);
      restes.push((await json<RefusCoffreFinday>(r)).essaisRestants);
    }
    expect(restes).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    expect(await etat(ana)).toEqual({ existe: true, detruit: true, essaisRestants: 0 });

    // Même le bon code n'y peut plus rien.
    t.avancer(11 * MINUTE);
    const apres = await ouvrir(ana, "482913");
    expect(apres.status).toBe(410);
    expect((await json<{ erreur: string }>(apres)).erreur).toBe("coffre_detruit");

    // La clé est effacée de la base, pas seulement cachée.
    const moi = await json<Moi>(await ana.appel("/api/moi"));
    const ligne = await env.DB.prepare("SELECT cle_chiffree, sel, verificateur FROM finday_coffres WHERE utilisateur_id = ?1").bind(moi.id).first();
    expect(ligne).toEqual({ cle_chiffree: null, sel: null, verificateur: null });
  });

  it("limite la fréquence des essais", async () => {
    const { ana } = await preparerCoffre();
    await deposer(ana, cleAleatoire(), "482913");
    for (let i = 0; i < 5; i++) expect((await ouvrir(ana, String(200000 + i))).status).toBe(403);
    expect((await ouvrir(ana, "482913")).status).toBe(429);
    // Le refus pour fréquence ne coûte pas d'essai.
    expect((await etat(ana)).essaisRestants).toBe(5);
  });

  it("change de code avec la même clé, et un nouveau dépôt relève un coffre détruit", async () => {
    const { t, ana } = await preparerCoffre();
    const cle = cleAleatoire();
    await deposer(ana, cle, "482913");
    await ouvrir(ana, "111112");
    expect((await deposer(ana, cle, "730518")).status).toBe(200);
    expect((await etat(ana)).essaisRestants).toBe(10);
    expect((await ouvrir(ana, "482913")).status).toBe(403);
    expect(await json<OuvertureCoffreFinday>(await ouvrir(ana, "730518"))).toEqual({ cle });

    for (let i = 0; i < 10; i++) {
      t.avancer(11 * MINUTE);
      await ouvrir(ana, String(300000 + i));
    }
    expect((await etat(ana)).detruit).toBe(true);
    const neuve = cleAleatoire();
    expect((await deposer(ana, neuve, "730518")).status).toBe(200);
    t.avancer(11 * MINUTE);
    expect(await json<OuvertureCoffreFinday>(await ouvrir(ana, "730518"))).toEqual({ cle: neuve });
  });

  it("supprime le coffre", async () => {
    const { ana } = await preparerCoffre();
    await deposer(ana, cleAleatoire(), "482913");
    expect((await ana.appel("/api/finday/coffre", { method: "DELETE" })).status).toBe(204);
    expect(await etat(ana)).toEqual({ existe: false, detruit: false, essaisRestants: 0 });
    expect((await ouvrir(ana, "482913")).status).toBe(404);
  });

  it("répond 503 sans secret, ou avec un secret mal formé, mais permet toujours d'effacer", async () => {
    for (const secret of [null, "trop-court", btoa("x".repeat(16))]) {
      const { ana } = await preparerCoffre(secret);
      for (const r of [await ana.appel("/api/finday/coffre"), await deposer(ana, cleAleatoire(), "482913"), await ouvrir(ana, "482913")]) {
        expect(r.status).toBe(503);
        expect((await json<{ erreur: string }>(r)).erreur).toBe("coffre_indisponible");
      }
      expect((await ana.appel("/api/finday/coffre", { method: "DELETE" })).status).toBe(204);
    }
  });

  it("valide les entrées", async () => {
    const { ana } = await preparerCoffre();
    const cle = cleAleatoire();
    for (const corps of [
      { cle, code: "12345" },
      { cle, code: "1234567" },
      { cle, code: "12a456" },
      { cle, code: 482913 },
      { cle: cle.slice(1), code: "482913" },
      { cle: `${cle.slice(0, 42)}+`, code: "482913" },
      { cle, code: "482913", autre: true },
      { code: "482913" },
    ]) {
      const r = await ana.appel("/api/finday/coffre", { method: "PUT", json: corps });
      expect(r.status, JSON.stringify(corps)).toBe(400);
    }
    // Codes trop faciles : refusés au dépôt.
    for (const code of ["000000", "123456", "654321", "121212", "123123", "112233"]) {
      expect((await deposer(ana, cle, code)).status, code).toBe(400);
    }
    expect((await etat(ana)).existe).toBe(false);
    await deposer(ana, cle, "482913");
    const r = await ana.appel("/api/finday/coffre/ouvrir", { method: "POST", json: { code: "48291" } });
    expect(r.status).toBe(400);
    // Un format invalide ne coûte pas d'essai.
    expect((await etat(ana)).essaisRestants).toBe(10);
  });

  it("isole les comptes", async () => {
    const { t, ana } = await preparerCoffre();
    const bob = await t.connecter(identite("bob"));
    const cleAna = cleAleatoire();
    await deposer(ana, cleAna, "482913");
    expect(await etat(bob)).toEqual({ existe: false, detruit: false, essaisRestants: 0 });
    expect((await ouvrir(bob, "482913")).status).toBe(404);
    await deposer(bob, cleAleatoire(), "482913");
    await ouvrir(bob, "999990");
    expect((await etat(ana)).essaisRestants).toBe(10);
    await bob.appel("/api/finday/coffre", { method: "DELETE" });
    expect(await json<OuvertureCoffreFinday>(await ouvrir(ana, "482913"))).toEqual({ cle: cleAna });

    // Une clé chiffrée recopiée sur la ligne d'un autre compte ne s'ouvre pas : elle est liée au compte.
    const idAna = (await json<Moi>(await ana.appel("/api/moi"))).id;
    const idBob = (await json<Moi>(await bob.appel("/api/moi"))).id;
    await env.DB.prepare(
      `INSERT INTO finday_coffres (utilisateur_id, cle_chiffree, sel, verificateur, essais_restants, cree_le, maj_le)
       SELECT ?2, cle_chiffree, sel, verificateur, essais_restants, cree_le, maj_le FROM finday_coffres WHERE utilisateur_id = ?1`,
    )
      .bind(idAna, idBob)
      .run();
    const copie = await ouvrir(bob, "482913");
    expect(copie.status).toBe(403);
  });

  it("refuse un appel sans session", async () => {
    const { t } = await preparerCoffre();
    expect((await t.requete("/api/finday/coffre")).status).toBe(401);
  });

  it("disparaît avec le compte", async () => {
    const { ana } = await preparerCoffre();
    const pseudo = `ana_${crypto.randomUUID().slice(0, 6)}`;
    const moi = await json<Moi>(await ana.appel("/api/moi", { method: "PATCH", json: { pseudo } }));
    await deposer(ana, cleAleatoire(), "482913");
    expect((await ana.appel("/api/moi", { method: "DELETE", json: { confirmation: pseudo } })).status).toBe(204);
    const reste = await env.DB.prepare("SELECT COUNT(*) AS n FROM finday_coffres WHERE utilisateur_id = ?1").bind(moi.id).first<{ n: number }>();
    expect(reste?.n).toBe(0);
  });
});

describe("Finday : codes du coffre trop faciles", () => {
  it("écarte répétitions, suites et motifs", () => {
    for (const code of ["000000", "999999", "123456", "012345", "456789", "987654", "543210", "121212", "909090", "123123", "112233", "998877"]) {
      expect(codeCoffreFaible(code), code).toBe(true);
    }
    for (const code of ["482913", "730518", "100000", "135790", "246813"]) {
      expect(codeCoffreFaible(code), code).toBe(false);
    }
    expect(codeCoffreFaible("12345")).toBe(true);
  });
});
