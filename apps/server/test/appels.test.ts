import { describe, expect, it } from "vitest";
import type { ReponseIce } from "@unichat/shared";
import { identite, preparer } from "./outils";

const STUN = ["stun:stun.cloudflare.com:3478"];

async function connecte() {
  const t = await preparer();
  const appareil = await t.connecter(identite("ana"));
  return { t, appareil };
}

describe("Appels : serveurs ICE", () => {
  it("exige une session", async () => {
    const { t } = await connecte();
    expect((await t.requete("/api/appels/ice")).status).toBe(401);
  });

  it("sans secrets Cloudflare : STUN seul, sans erreur et sans appel externe", async () => {
    const { t, appareil } = await connecte();
    const r = await appareil.appel("/api/appels/ice");
    expect(r.status).toBe(200);
    const corps = (await r.json()) as ReponseIce;
    expect(corps.iceServers).toEqual([{ urls: STUN }]);
    expect(corps.expireLe).toBeGreaterThan(Date.now());
    expect(t.turn.appels).toHaveLength(0);
  });

  it("avec secrets : renvoie le TURN de Cloudflare, demandé pour une heure", async () => {
    const { t, appareil } = await connecte();
    t.environnement.CLOUDFLARE_TURN_CLE_ID = "cle-essai";
    t.environnement.CLOUDFLARE_TURN_JETON = "jeton-essai";
    const corps = (await (await appareil.appel("/api/appels/ice")).json()) as ReponseIce;
    expect(corps.iceServers.at(-1)).toMatchObject({ username: "u-essai", credential: "c-essai" });
    expect(t.turn.appels[0]).toEqual({
      url: "https://rtc.live.cloudflare.com/v1/turn/keys/cle-essai/credentials/generate-ice-servers",
      autorisation: "Bearer jeton-essai",
      corps: JSON.stringify({ ttl: 3600 }),
    });
  });

  it("si Cloudflare échoue : repli sur STUN, sans erreur", async () => {
    const { t, appareil } = await connecte();
    t.environnement.CLOUDFLARE_TURN_CLE_ID = "cle-essai";
    t.environnement.CLOUDFLARE_TURN_JETON = "jeton-essai";
    t.turn.mode = "echec";
    const r = await appareil.appel("/api/appels/ice");
    expect(r.status).toBe(200);
    expect(((await r.json()) as ReponseIce).iceServers).toEqual([{ urls: STUN }]);
  });

  it("limite à 60 demandes par heure et par compte", async () => {
    const { appareil } = await connecte();
    for (let i = 0; i < 60; i++) expect((await appareil.appel("/api/appels/ice")).status).toBe(200);
    expect((await appareil.appel("/api/appels/ice")).status).toBe(429);
  });
});
