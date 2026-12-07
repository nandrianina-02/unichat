import { describe, expect, it } from "vitest";
import { normaliserTelephone, type ReponseDecouverte } from "@unichat/shared";
import { identite, preparer } from "./outils";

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
