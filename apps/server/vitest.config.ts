import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Les tests tournent dans le moteur des Workers (workerd), avec une base D1
// locale à laquelle on applique les vraies migrations.
export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  // Clé VAPID propre aux tests, recréée à chaque lancement : rien de secret.
  const paire = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const vapid = JSON.stringify(await crypto.subtle.exportKey("jwk", paire.privateKey));
  // Compte de service Firebase factice, clé RSA recréée à chaque lancement : il
  // permet de tester le réveil Finday sans aucun secret réel.
  const rsa = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", rsa.privateKey)).toString("base64");
  const compteFirebase = JSON.stringify({
    client_email: "essai@projet-essai.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----
${pkcs8}
-----END PRIVATE KEY-----
`,
    project_id: "projet-essai",
  });
  // Envois Firebase reçus par le faux service, relus par les tests (GET) et vidés (DELETE).
  const envoisFcm: { jeton?: string; data: Record<string, string>; ttl: string; priorite: string }[] = [];
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: { TEST_MIGRATIONS: migrations, VAPID_PRIVEE: vapid, FCM_COMPTE_SERVICE: compteFirebase },
          // La liaison vers Mess (wrangler.jsonc) n'existe pas ici : les tests
          // passent par le faux Mess de test/outils.ts.
          serviceBindings: { MESS: () => new Response("Mess absent des tests", { status: 503 }) },
          // Requêtes sortantes des boîtes (notifications) : un faux service de
          // notification. Un abonnement « disparu » répond 410, comme une
          // application désinstallée ; tout le reste est refusé.
          outboundService: async (requete: Request) => {
            const url = new URL(requete.url);
            if (url.hostname === "fcm-journal.test") {
              if (requete.method === "DELETE") envoisFcm.length = 0;
              return Response.json(envoisFcm);
            }
            if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "jeton-essai", expires_in: 3600 });
            if (url.hostname === "fcm.googleapis.com" && url.pathname.startsWith("/v1/projects/")) {
              const { message } = (await requete.json()) as { message: { token?: string; data: Record<string, string>; android: { priority: string; ttl: string } } };
              // Le journal est commun à tous les fichiers de tests, qui tournent en parallèle : les réveils
              // d'essai (test/fcm-essai.test.ts) n'y entrent pas, pour ne pas fausser les décomptes des autres.
              if (message.data?.type !== "essai") {
                envoisFcm.push({ jeton: message.token, data: message.data, ttl: message.android.ttl, priorite: message.android.priority });
              }
              // Un jeton contenant « mort » est un appareil désinstallé : Firebase répond 404.
              return message.token?.includes("mort") ? new Response("UNREGISTERED", { status: 404 }) : Response.json({ name: "ok" });
            }
            if (url.hostname === "fcm.googleapis.com") return new Response(null, { status: url.pathname.includes("disparu") ? 410 : 201 });
            return new Response("hors ligne", { status: 502 });
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/preparation.ts"],
    },
  };
});
