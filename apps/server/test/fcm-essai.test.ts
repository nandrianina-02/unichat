import { describe, expect, it } from "vitest";
import { codeErreurFcm } from "../src/lib/fcm";
import { identite, preparer } from "./outils";

/*
 * Réveil d'essai lancé depuis les réglages de Finday : il dit si Google
 * accepte l'envoi, et sinon pourquoi, sans jamais renvoyer le jeton.
 */

type Essai = { projet: string; appareils: number; resultats: { accepte: boolean; erreur?: string }[] };

describe("réveil d'essai Finday", () => {
  it("envoie un réveil à chacun de mes appareils et rapporte le résultat", async () => {
    const t = await preparer();
    const appareil = await t.connecter(identite("essai"));
    const jeton = `jeton-valable-${crypto.randomUUID()}`;
    expect((await appareil.appel("/api/push/fcm", { method: "POST", json: { jeton } })).status).toBe(201);

    const reponse = await appareil.appel("/api/push/fcm/essai", { method: "POST" });
    expect(reponse.status).toBe(200);
    const essai = (await reponse.json()) as Essai;
    expect(essai).toEqual({ projet: "projet-essai", appareils: 1, resultats: [{ accepte: true }] });
    expect(JSON.stringify(essai)).not.toContain(jeton);
  });

  it("rapporte le refus de Google et oublie un jeton mort", async () => {
    const t = await preparer();
    const appareil = await t.connecter(identite("essai"));
    const jeton = `jeton-mort-${crypto.randomUUID()}`;
    await appareil.appel("/api/push/fcm", { method: "POST", json: { jeton } });

    const essai = (await (await appareil.appel("/api/push/fcm/essai", { method: "POST" })).json()) as Essai;
    expect(essai.resultats).toEqual([{ accepte: false, erreur: "HTTP_404" }]);
    const reste = await t.environnement.DB.prepare("SELECT COUNT(*) AS n FROM jetons_fcm WHERE jeton = ?1").bind(jeton).first<{ n: number }>();
    expect(reste!.n).toBe(0);
  });

  it("sans appareil enregistré, ne contacte personne", async () => {
    const t = await preparer();
    const appareil = await t.connecter(identite("essai"));
    const essai = (await (await appareil.appel("/api/push/fcm/essai", { method: "POST" })).json()) as Essai;
    expect(essai.appareils).toBe(0);
    expect(essai.resultats).toEqual([]);
  });
});

describe("code de refus de Google", () => {
  it("préfère le code propre à Firebase au statut général", () => {
    const texte = JSON.stringify({
      error: { status: "PERMISSION_DENIED", details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "SENDER_ID_MISMATCH" }] },
    });
    expect(codeErreurFcm(403, texte)).toBe("SENDER_ID_MISMATCH");
    expect(codeErreurFcm(401, JSON.stringify({ error: { status: "UNAUTHENTICATED" } }))).toBe("UNAUTHENTICATED");
    const desactivee = JSON.stringify({
      error: { status: "PERMISSION_DENIED", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED" }] },
    });
    expect(codeErreurFcm(403, desactivee)).toBe("SERVICE_DISABLED");
    expect(codeErreurFcm(502, "<html>")).toBe("HTTP_502");
  });
});
