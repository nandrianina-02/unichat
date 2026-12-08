import { describe, expect, it } from "vitest";
import { normaliserTelephone, type Moi, type ReponseDecouverte } from "@unichat/shared";
import { identite, preparer } from "./outils";

type Contexte = Awaited<ReturnType<typeof preparer>>;
type Appareil = Awaited<ReturnType<typeof personne>>;

async function json<T>(r: Response): Promise<T> {
  return (await r.json()) as T;
}

async function personne(t: Contexte, prefixe: string) {
  const appareil = await t.connecter(identite(prefixe));
  await appareil.appel("/api/moi", { method: "PATCH", json: { pseudo: `${prefixe}_${crypto.randomUUID().slice(0, 8)}` } });
  return appareil;
}

async function principal(t: Contexte, appareil: Appareil, numero: string) {
  await appareil.appel("/api/moi/telephone", { method: "POST", json: { numero } });
  const code = t.mess.codeRecu(normaliserTelephone(numero)!);
  expect((await appareil.appel("/api/moi/telephone/verifier", { method: "POST", json: { code } })).status).toBe(200);
}

/** Demande un code pour un numéro secondaire et le saisit ; rend la réponse de la vérification. */
async function secondaire(t: Contexte, appareil: Appareil, numero: string) {
  const demande = await appareil.appel("/api/moi/telephones", { method: "POST", json: { numero } });
  expect(demande.status).toBe(200);
  const code = t.mess.codeRecu(normaliserTelephone(numero)!);
  return appareil.appel("/api/moi/telephones/verifier", { method: "POST", json: { code } });
}

async function empreinte(numero: string): Promise<string> {
  const octets = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(numero)));
  return Array.from(octets, (o) => o.toString(16).padStart(2, "0")).join("");
}

async function trouves(lecteur: Appareil, numero: string): Promise<string[]> {
  const e = await empreinte(numero);
  const r = await lecteur.appel("/api/decouverte", { method: "POST", json: { prefixes: [e.slice(0, 6)] } });
  return (await json<ReponseDecouverte>(r)).trouves.map((d) => d.empreinte);
}

describe("deux numéros par compte", () => {
  it("ajoute un second numéro, principal d'abord dans la liste", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    await principal(t, ana, "034 11 345 67");
    const r = await secondaire(t, ana, "033 91 765 43");
    expect(r.status).toBe(200);
    const moi = await json<Moi>(r);
    expect(moi.telephone).toBe("+261341134567");
    expect(moi.telephones).toEqual(["+261341134567", "+261339176543"]);
    expect(moi.verificationTelephone).toBeNull();
  });

  it("refuse un second numéro sans principal, puis un troisième", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    expect((await ana.appel("/api/moi/telephones", { method: "POST", json: { numero: "0321212233" } })).status).toBe(400);
    await principal(t, ana, "0341234567");
    expect((await secondaire(t, ana, "0339276543")).status).toBe(200);
    const r = await ana.appel("/api/moi/telephones", { method: "POST", json: { numero: "0321212233" } });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { message: string }).message).toMatch(/deux numéros/);
    expect(t.mess.sms.filter((s) => s.numero === "+261321212233")).toHaveLength(0);
  });

  it("refuse le numéro du compte lui-même et celui d'un autre compte", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    const bob = await personne(t, "bob");
    await principal(t, ana, "0341334567");
    await principal(t, bob, "0329398877");
    expect((await ana.appel("/api/moi/telephones", { method: "POST", json: { numero: "0341334567" } })).status).toBe(400);
    const r = await ana.appel("/api/moi/telephones", { method: "POST", json: { numero: "0329398877" } });
    expect(r.status).toBe(409);
    expect(t.mess.sms.filter((s) => s.numero === "+261329398877")).toHaveLength(1);
  });

  it("un numéro secondaire d'un compte ne peut pas devenir celui d'un autre en secondaire", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    const bob = await personne(t, "bob");
    await principal(t, ana, "0341434567");
    await secondaire(t, ana, "0339476543");
    await principal(t, bob, "0321434567");
    expect((await bob.appel("/api/moi/telephones", { method: "POST", json: { numero: "0339476543" } })).status).toBe(409);
  });

  it("rend le compte trouvable par l'un ou l'autre numéro", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    const bob = await personne(t, "bob");
    await principal(t, ana, "0341534567");
    await secondaire(t, ana, "0339576543");
    expect(await trouves(bob, "+261341534567")).toContain(await empreinte("+261341534567"));
    expect(await trouves(bob, "+261339576543")).toContain(await empreinte("+261339576543"));
    // La recherche exacte par numéro suit la même règle.
    const parSecond = await bob.appel(`/api/recherche?q=${encodeURIComponent("033 95 765 43")}`);
    expect((await json<{ resultats: unknown[] }>(parSecond)).resultats).toHaveLength(1);
  });

  it("ouvre le même compte en se connectant par le second numéro", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    await principal(t, ana, "0341634567");
    await secondaire(t, ana, "0339676543");
    const idAna = (await json<Moi>(await ana.appel("/api/moi"))).id;
    const parSecond = await t.connecterParTelephone("0339676543");
    const moi = await json<Moi>(await parSecond.appel("/api/moi"));
    expect(moi.id).toBe(idAna);
    expect(moi.telephones).toHaveLength(2);
  });

  it("retire un numéro secondaire et son empreinte, jamais le principal", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    const bob = await personne(t, "bob");
    await principal(t, ana, "0341734567");
    await secondaire(t, ana, "0339776543");

    const refusPrincipal = await ana.appel(`/api/moi/telephones/${encodeURIComponent("+261341734567")}`, { method: "DELETE" });
    expect(refusPrincipal.status).toBe(400);

    const apres = await json<Moi>(await ana.appel(`/api/moi/telephones/${encodeURIComponent("+261339776543")}`, { method: "DELETE" }));
    expect(apres.telephones).toEqual(["+261341734567"]);
    expect(await trouves(bob, "+261339776543")).toHaveLength(0);
    expect(await trouves(bob, "+261341734567")).toHaveLength(1);
    // Le numéro libéré peut servir à un autre compte.
    await principal(t, bob, "0339776543");
  });

  it("garde le second numéro comme principal quand on retire le principal", async () => {
    const t = await preparer();
    const ana = await personne(t, "ana");
    await principal(t, ana, "0341834567");
    await secondaire(t, ana, "0339876543");
    const moi = await json<Moi>(await ana.appel("/api/moi/telephone", { method: "DELETE" }));
    expect(moi.telephone).toBe("+261339876543");
    expect(moi.telephones).toEqual(["+261339876543"]);
  });
});
