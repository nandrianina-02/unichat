import { beforeEach, describe, expect, it } from "vitest";
import type { MessageServeur, Moi } from "@unichat/shared";
import { APPELS_PAR_HEURE } from "@unichat/shared";
import { inscrireCles, trameChiffree } from "./chiffre-outils";
import { identite, preparer } from "./outils";

type Contexte = Awaited<ReturnType<typeof preparer>>;
type Appareil = Awaited<ReturnType<Contexte["connecter"]>>;
type Envoi = { jeton?: string; data: Record<string, string>; ttl: string; priorite: string };

/*
 * Signalisation d'appel (docs/FINDAY.md §12, lot 2) : l'indice en clair
 * `urgence: "appel"` sur une action réveille Finday avec une sonnerie, le faux
 * Firebase de vitest.config.ts enregistre ce qu'il reçoit.
 */

const journalFcm = async (): Promise<Envoi[]> => (await fetch("https://fcm-journal.test/")).json();
const viderJournalFcm = () => fetch("https://fcm-journal.test/", { method: "DELETE" });

/** Le réveil part après la réponse à l'expéditeur : on attend qu'il apparaisse. */
async function attendreEnvois(n: number): Promise<Envoi[]> {
  for (let i = 0; i < 60; i++) {
    const envois = await journalFcm();
    if (envois.length >= n) return envois;
    await new Promise((r) => setTimeout(r, 50));
  }
  return journalFcm();
}

async function personne(t: Contexte, prefixe: string) {
  const id = identite(prefixe);
  const appareil = await t.connecter(id);
  const moi = (await (await appareil.appel("/api/moi", {
    method: "PATCH",
    json: { pseudo: `${prefixe}_${crypto.randomUUID().slice(0, 8)}` },
  })).json()) as Moi;
  await inscrireCles(appareil);
  return { appareil, id: moi.id };
}

async function ouvrir(appareil: Appareil) {
  const connexion = await appareil.tempsReel();
  if (connexion.refus !== null) throw new Error(`connexion refusée : ${connexion.refus}`);
  connexion.envoyer({ t: "bonjour", depuis: null });
  await connexion.attendre((m): m is Extract<MessageServeur, { t: "lot" }> => m.t === "lot");
  return connexion;
}

const estAccepte = (m: MessageServeur): m is Extract<MessageServeur, { t: "accepte" }> => m.t === "accepte";
const estRefus = (m: MessageServeur): m is Extract<MessageServeur, { t: "refuse" }> => m.t === "refuse";

async function enregistrerJeton(appareil: Appareil, jeton: string) {
  expect((await appareil.appel("/api/push/fcm", { method: "POST", json: { jeton } })).status).toBe(201);
}

async function duo(jetonBob?: string) {
  const t = await preparer();
  const ana = await personne(t, "ana");
  const bob = await personne(t, "bob");
  if (jetonBob) await enregistrerJeton(bob.appareil, jetonBob);
  const wsAna = await ouvrir(ana.appareil);
  await viderJournalFcm();
  const envoyer = async (opts: { genre?: "message" | "action"; urgence?: "appel" }) => {
    const trame = await trameChiffree(ana.appareil, ana.id, { a: bob.id, comptes: [bob.id], ...opts });
    wsAna.envoyer(trame);
    return wsAna.attendre((m): m is Extract<MessageServeur, { t: "accepte" | "refuse" }> => (estAccepte(m) || estRefus(m)) && m.id === trame.id);
  };
  return { t, ana, bob, wsAna, envoyer };
}

beforeEach(() => viderJournalFcm());

describe("appel entrant : indice d'urgence", () => {
  it("action marquée : acceptée, et réveil Finday de type appel, priorité haute, 60 s", async () => {
    const { envoyer } = await duo("jeton-bob-appareil-un-0123456789");
    expect((await envoyer({ genre: "action", urgence: "appel" })).t).toBe("accepte");
    const envois = await attendreEnvois(1);
    expect(envois).toEqual([{ jeton: "jeton-bob-appareil-un-0123456789", data: { type: "appel" }, ttl: "60s", priorite: "HIGH" }]);
  });

  it("l'enveloppe remise au destinataire porte l'indice", async () => {
    const { t, bob, envoyer } = await duo();
    const wsBob = await ouvrir(bob.appareil);
    await envoyer({ genre: "action", urgence: "appel" });
    const entree = await wsBob.attendre(
      (m): m is Extract<MessageServeur, { t: "entree" }> => m.t === "entree" && m.entree.type === "chiffre" && m.entree.enveloppe.genre === "action",
    );
    expect(entree.entree.type === "chiffre" && entree.entree.enveloppe.urgence).toBe("appel");
    expect(t).toBeDefined();
  });

  it("refusée sur un message, avec une explication", async () => {
    const { envoyer } = await duo("jeton-bob-appareil-un-0123456789");
    const r = await envoyer({ genre: "message", urgence: "appel" });
    expect(r).toMatchObject({ t: "refuse", message: "L'indice d'urgence n'est accepté que sur une action." });
    expect(await journalFcm()).toEqual([]);
  });

  it("valeur inconnue refusée", async () => {
    const { ana, bob, wsAna } = await duo();
    const trame = { ...(await trameChiffree(ana.appareil, ana.id, { a: bob.id, comptes: [bob.id], genre: "action" })), urgence: "alerte" };
    wsAna.envoyer(trame as never);
    expect((await wsAna.attendre(estRefus)).id).toBe(trame.id);
  });

  it("sans le champ : réveil ordinaire pour un message, aucun pour une action", async () => {
    const { envoyer, ana } = await duo("jeton-bob-appareil-un-0123456789");
    await envoyer({ genre: "message" });
    const envois = await attendreEnvois(1);
    expect(envois).toHaveLength(1);
    // L'expéditeur (identifiant opaque) accompagne le réveil : Finday affiche son nom sans attendre la synchronisation.
    expect(envois[0]).toMatchObject({ data: { type: "message", de: ana.id }, ttl: "86400s", priorite: "HIGH" });
    await viderJournalFcm();
    await envoyer({ genre: "action" });
    await new Promise((r) => setTimeout(r, 300));
    expect(await journalFcm()).toEqual([]);
  });

  it("jeton mort oublié lors d'un réveil d'appel", async () => {
    const { t, bob, envoyer } = await duo("jeton-mort-desinstalle-0123456789");
    await envoyer({ genre: "action", urgence: "appel" });
    await attendreEnvois(1);
    const compter = async () =>
      (await t.environnement.DB.prepare("SELECT COUNT(*) AS n FROM jetons_fcm WHERE utilisateur_id = ?1").bind(bob.id).first<{ n: number }>())!.n;
    for (let i = 0; i < 40 && (await compter()) > 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(await compter()).toBe(0);
  });

  it(`limite de ${APPELS_PAR_HEURE} appels par heure et par compte`, async () => {
    const { envoyer } = await duo();
    for (let i = 0; i < APPELS_PAR_HEURE; i++) expect((await envoyer({ genre: "action", urgence: "appel" })).t).toBe("accepte");
    const refus = await envoyer({ genre: "action", urgence: "appel" });
    expect(refus).toMatchObject({ t: "refuse", message: "Trop d'appels récemment. Réessayez dans quelques minutes." });
    // Les actions ordinaires (candidats ICE, fin d'appel) ne sont pas touchées.
    expect((await envoyer({ genre: "action" })).t).toBe("accepte");
  });
});

describe("réveil discret (réaction)", () => {
  it("action marquée : réveil Finday de type action, sans expéditeur", async () => {
    const { ana, bob, wsAna } = await duo("jeton-bob-appareil-un-0123456789");
    const trame = { ...(await trameChiffree(ana.appareil, ana.id, { a: bob.id, comptes: [bob.id], genre: "action" })), reveil: true as const };
    wsAna.envoyer(trame);
    expect((await wsAna.attendre(estAccepte)).id).toBe(trame.id);
    const envois = await attendreEnvois(1);
    expect(envois).toHaveLength(1);
    expect(envois[0]).toMatchObject({ jeton: "jeton-bob-appareil-un-0123456789", priorite: "HIGH" });
    expect(Object.keys(envois[0]!.data).sort()).toEqual(["conversation", "type"]);
    expect(envois[0]!.data.type).toBe("action");
  });

  it("l'enveloppe remise au destinataire porte l'indice", async () => {
    const { ana, bob, wsAna } = await duo();
    const wsBob = await ouvrir(bob.appareil);
    const trame = { ...(await trameChiffree(ana.appareil, ana.id, { a: bob.id, comptes: [bob.id], genre: "action" })), reveil: true as const };
    wsAna.envoyer(trame);
    const entree = await wsBob.attendre(
      (m): m is Extract<MessageServeur, { t: "entree" }> => m.t === "entree" && m.entree.type === "chiffre" && m.entree.enveloppe.genre === "action",
    );
    expect(entree.entree.type === "chiffre" && entree.entree.enveloppe.reveil).toBe(true);
  });

  it("refusé sur un message et avec l'indice d'urgence", async () => {
    const { ana, bob, wsAna } = await duo("jeton-bob-appareil-un-0123456789");
    const surMessage = { ...(await trameChiffree(ana.appareil, ana.id, { a: bob.id, comptes: [bob.id] })), reveil: true as const };
    wsAna.envoyer(surMessage);
    expect((await wsAna.attendre(estRefus)).id).toBe(surMessage.id);
    const avecUrgence = {
      ...(await trameChiffree(ana.appareil, ana.id, { a: bob.id, comptes: [bob.id], genre: "action", urgence: "appel" })),
      reveil: true as const,
    };
    wsAna.envoyer(avecUrgence);
    expect((await wsAna.attendre(estRefus)).id).toBe(avecUrgence.id);
  });
});

describe("rafales d'envois", () => {
  it("la signalisation d'un appel (40 actions en rafale) n'est pas coupée", async () => {
    const { ana, bob, wsAna } = await duo();
    const trames = await Promise.all(Array.from({ length: 40 }, () => trameChiffree(ana.appareil, ana.id, { a: bob.id, comptes: [bob.id], genre: "action" })));
    for (const trame of trames) wsAna.envoyer(trame);
    for (let i = 0; i < trames.length; i++) expect((await wsAna.attendre(estAccepte)).t).toBe("accepte");
  });

  it("les messages restent limités à 20 par 10 s", async () => {
    const { ana, bob, wsAna } = await duo();
    const trames = await Promise.all(Array.from({ length: 22 }, () => trameChiffree(ana.appareil, ana.id, { a: bob.id, comptes: [bob.id] })));
    for (const trame of trames) wsAna.envoyer(trame);
    const refus = await wsAna.attendre(estRefus);
    expect(refus.message).toContain("trop de messages");
  });
});
