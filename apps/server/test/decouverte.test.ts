import { describe, expect, it } from "vitest";
import { PLAFOND_REVELES_JOUR, PLAFOND_REVELES_JOUR_SANS_NUMERO, normaliserTelephone, type ReponseDecouverte } from "@unichat/shared";
import { JOUR, identite, preparer } from "./outils";

type Contexte = Awaited<ReturnType<typeof preparer>>;

async function json<T>(r: Response): Promise<T> {
  return (await r.json()) as T;
}

async function personne(t: Contexte, prefixe: string) {
  const appareil = await t.connecter(identite(prefixe));
  await appareil.appel("/api/moi", { method: "PATCH", json: { pseudo: `${prefixe}_${crypto.randomUUID().slice(0, 8)}` } });
  return appareil;
}

async function verifier(t: Contexte, appareil: Awaited<ReturnType<typeof personne>>, numero: string) {
  await appareil.appel("/api/moi/telephone", { method: "POST", json: { numero } });
  const code = t.mess.codeRecu(normaliserTelephone(numero)!);
  return appareil.appel("/api/moi/telephone/verifier", { method: "POST", json: { code } });
}

async function empreinte(numero: string): Promise<string> {
  const octets = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(numero)));
  return Array.from(octets, (o) => o.toString(16).padStart(2, "0")).join("");
}

describe("découverte des contacts (Finday)", () => {
  it("trouve un compte par le fragment d'empreinte de son numéro vérifié", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    const bob = await personne(t, "bob");
    expect((await verifier(t, ana, "033 98 765 43")).status).toBe(200);
    expect((await verifier(t, bob, "034 12 345 67")).status).toBe(200);

    const e = await empreinte("+261341234567");
    const r = await ana.appel("/api/decouverte", { method: "POST", json: { prefixes: [e.slice(0, 6)] } });
    expect(r.status).toBe(200);
    const { trouves } = await json<ReponseDecouverte>(r);
    expect(trouves.map((d) => d.empreinte)).toContain(e);
  });

  it("ne renvoie ni soi-même, ni un compte qui n'est pas trouvable par numéro", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    const bob = await personne(t, "bob");
    expect((await verifier(t, ana, "033 11 222 33")).status).toBe(200);
    expect((await verifier(t, bob, "032 44 555 66")).status).toBe(200);
    await bob.appel("/api/moi", { method: "PATCH", json: { trouvableParTelephone: false } });

    const prefixes = [(await empreinte("+261331122233")).slice(0, 6), (await empreinte("+261324455566")).slice(0, 6)];
    const { trouves } = await json<ReponseDecouverte>(await ana.appel("/api/decouverte", { method: "POST", json: { prefixes } }));
    expect(trouves).toHaveLength(0);
  });

  it("sert un compte sans numéro (téléphone sans SIM), sous un plafond quotidien plus bas", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    const bob = await personne(t, "bob");
    expect((await verifier(t, bob, "034 12 345 67")).status).toBe(200);
    const e = await empreinte("+261341234567");
    const r = await ana.appel("/api/decouverte", { method: "POST", json: { prefixes: [e.slice(0, 6)] } });
    expect(r.status).toBe(200);
    expect((await json<ReponseDecouverte>(r)).trouves.map((d) => d.empreinte)).toContain(e);
  });

  it("refuse autre chose que des fragments hexadécimaux", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    expect((await verifier(t, ana, "033 98 765 43")).status).toBe(200);
    const r = await ana.appel("/api/decouverte", { method: "POST", json: { prefixes: ["+261341234567"] } });
    expect(r.status).toBe(400);
  });
});

describe("découverte des contacts : plafond de comptes révélés par jour", () => {
  async function cible(t: Contexte, i: number) {
    const p = await personne(t, `cible${i}`);
    const numero = `034 20 ${String(100 + i).padStart(3, "0")} 00`;
    expect((await verifier(t, p, numero)).status).toBe(200);
    return (await empreinte(normaliserTelephone(numero)!)).slice(0, 6);
  }

  it("ne renvoie plus de nouveau compte au-delà du plafond du jour, puis repart le lendemain", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    // Sans numéro : plafond de 100. On abaisse la barre en préremplissant le compteur du jour.
    const prefixes = [await cible(t, 1), await cible(t, 2), await cible(t, 3)];
    const lecteur = (await (await ana.appel("/api/moi")).json()) as { id: string };
    const debut = Math.floor(t.maintenant() / JOUR) * JOUR;
    await t.environnement.DB.prepare("INSERT INTO limites (cle, debut, compte) VALUES (?1, ?2, ?3)")
      .bind(`decouverte-reveles:${lecteur.id}`, debut, PLAFOND_REVELES_JOUR_SANS_NUMERO - 2)
      .run();

    // Il reste 2 places : deux comptes sur trois, et l'indication que la liste est coupée.
    const r1 = await json<ReponseDecouverte>(await ana.appel("/api/decouverte", { method: "POST", json: { prefixes } }));
    expect(r1.trouves).toHaveLength(2);
    expect(r1.plafondAtteint).toBe(true);

    // Plafond atteint : plus rien.
    const r2 = await json<ReponseDecouverte>(await ana.appel("/api/decouverte", { method: "POST", json: { prefixes } }));
    expect(r2.trouves).toHaveLength(0);
    expect(r2.plafondAtteint).toBe(true);

    // Le lendemain le compteur repart de zéro.
    t.avancer(JOUR);
    const r3 = await json<ReponseDecouverte>(await ana.appel("/api/decouverte", { method: "POST", json: { prefixes } }));
    expect(r3.trouves).toHaveLength(3);
    expect(r3.plafondAtteint).toBeUndefined();
  });

  it("donne 300 comptes par jour avec un numéro vérifié, 100 sans", async () => {
    const t = await preparer();
    const sans = await personne(t, "sans");
    const avec = await personne(t, "avec");
    expect((await verifier(t, avec, "033 55 666 77")).status).toBe(200);
    const compte = async (a: typeof sans) => {
      const { id } = (await (await a.appel("/api/moi")).json()) as { id: string };
      const debut = Math.floor(t.maintenant() / JOUR) * JOUR;
      // 99 révélés pour le premier, 299 pour le second : une place de reste, pas plus.
      await t.environnement.DB.prepare("INSERT INTO limites (cle, debut, compte) VALUES (?1, ?2, ?3)")
        .bind(`decouverte-reveles:${id}`, debut, a === sans ? PLAFOND_REVELES_JOUR_SANS_NUMERO - 1 : PLAFOND_REVELES_JOUR - 1)
        .run();
    };
    await compte(sans);
    await compte(avec);
    const prefixes = [await cible(t, 4), await cible(t, 5)];
    for (const a of [sans, avec]) {
      const r = await json<ReponseDecouverte>(await a.appel("/api/decouverte", { method: "POST", json: { prefixes } }));
      expect(r.trouves).toHaveLength(1);
      expect(r.plafondAtteint).toBe(true);
    }
  });

  it("n'écrit pas quand rien n'est révélé", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    const r = await json<ReponseDecouverte>(await ana.appel("/api/decouverte", { method: "POST", json: { prefixes: ["abcdef"] } }));
    expect(r.trouves).toHaveLength(0);
    expect(r.plafondAtteint).toBeUndefined();
    const { id } = (await (await ana.appel("/api/moi")).json()) as { id: string };
    const ligne = await t.environnement.DB.prepare("SELECT 1 AS ok FROM limites WHERE cle = ?1").bind(`decouverte-reveles:${id}`).first();
    expect(ligne).toBeNull();
  });
});
