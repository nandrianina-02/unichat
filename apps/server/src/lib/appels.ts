import { DUREE_ICE_SECONDES, schemaServeurIce, type ReponseIce, type ServeurIce } from "@unichat/shared";
import { z } from "zod";

/**
 * Serveurs ICE des appels vocaux (docs/FINDAY.md §12).
 *
 * Forme de l'API Cloudflare Realtime TURN, d'après la page
 * https://developers.cloudflare.com/realtime/turn/generate-credentials/ :
 * POST https://rtc.live.cloudflare.com/v1/turn/keys/{clé}/credentials/generate-ice-servers
 * avec `Authorization: Bearer <jeton de la clé TURN>` et le corps `{ "ttl": <secondes> }` ;
 * réponse 201 `{ iceServers: [{ urls }, { urls, username, credential }] }`.
 * (L'ancienne route `credentials/generate` renvoie un objet unique : non utilisée.)
 */
const STUN_SEUL: ServeurIce[] = [{ urls: ["stun:stun.cloudflare.com:3478"] }];

const schemaCloudflare = z.object({ iceServers: z.array(schemaServeurIce).min(1).max(6) });

export async function serveursIce(
  env: { CLOUDFLARE_TURN_CLE_ID?: string; CLOUDFLARE_TURN_JETON?: string },
  recuperer: typeof fetch,
  maintenant: number,
): Promise<ReponseIce> {
  const expireLe = maintenant + DUREE_ICE_SECONDES * 1000;
  const repli: ReponseIce = { iceServers: STUN_SEUL, expireLe };
  if (!env.CLOUDFLARE_TURN_CLE_ID || !env.CLOUDFLARE_TURN_JETON) return repli;
  try {
    const reponse = await recuperer(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.CLOUDFLARE_TURN_CLE_ID)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${env.CLOUDFLARE_TURN_JETON}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: DUREE_ICE_SECONDES }),
      },
    );
    if (!reponse.ok) {
      await reponse.text().catch(() => "");
      return repli;
    }
    const lu = schemaCloudflare.safeParse(await reponse.json());
    // Les identifiants ne sont jamais journalisés : ni ici ni dans l'erreur.
    return lu.success ? { iceServers: lu.data.iceServers, expireLe } : repli;
  } catch {
    return repli;
  }
}
