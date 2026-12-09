/*
 * Firebase Cloud Messaging (API HTTP v1), pour réveiller l'application Finday
 * quand un message l'attend. Gratuit et sans quota pratique ; le compte de
 * service vient du secret FCM_COMPTE_SERVICE (JSON fourni par la console
 * Firebase), jamais du dépôt.
 *
 * Le message ne porte que le type d'événement et l'identifiant de la
 * discussion : le contenu reste chiffré dans la boîte aux lettres, Finday le
 * récupère et le déchiffre elle-même.
 */

interface CompteService {
  client_email: string;
  private_key: string;
  project_id: string;
}

let jetonEnCache: { valeur: string; expire: number; compte: string } | null = null;

export function lireCompteService(secret: string | undefined): CompteService | null {
  if (!secret) return null;
  try {
    const c = JSON.parse(secret) as Partial<CompteService>;
    return c.client_email && c.private_key && c.project_id ? (c as CompteService) : null;
  } catch {
    return null;
  }
}

function base64url(octets: Uint8Array | string): string {
  const brut = typeof octets === "string" ? new TextEncoder().encode(octets) : octets;
  let s = "";
  for (const o of brut) s += String.fromCharCode(o);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemVersDer(pem: string): ArrayBuffer {
  const corps = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const binaire = atob(corps);
  const octets = new Uint8Array(binaire.length);
  for (let i = 0; i < binaire.length; i++) octets[i] = binaire.charCodeAt(i);
  return octets.buffer;
}

/** Jeton d'accès Google (une heure), gardé en mémoire tant que l'instance vit. */
async function jetonAcces(compte: CompteService, recuperer: typeof fetch, maintenant: number): Promise<string> {
  if (jetonEnCache && jetonEnCache.compte === compte.client_email && jetonEnCache.expire > maintenant + 60_000) {
    return jetonEnCache.valeur;
  }
  const iat = Math.floor(maintenant / 1000);
  const entete = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const charge = base64url(
    JSON.stringify({
      iss: compte.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat,
      exp: iat + 3600,
    }),
  );
  const cle = await crypto.subtle.importKey(
    "pkcs8",
    pemVersDer(compte.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cle, new TextEncoder().encode(`${entete}.${charge}`)));
  const reponse = await recuperer("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${entete}.${charge}.${base64url(signature)}`,
    }),
  });
  if (!reponse.ok) throw new Error(`jeton d'accès Google refusé : ${codeErreurFcm(reponse.status, await reponse.text().catch(() => ""))}`);
  const json = (await reponse.json()) as { access_token: string; expires_in: number };
  jetonEnCache = { valeur: json.access_token, expire: maintenant + json.expires_in * 1000, compte: compte.client_email };
  return json.access_token;
}

/** Durée de vie par défaut d'un message : un jour. Un appel entrant la réduit (60 s, docs/FINDAY.md §12) : sonner une minute après coup n'a pas de sens. */
export const DUREE_VIE_FCM_DEFAUT = 86400;

/** Durée de vie du réveil d'un appel entrant : au-delà d'une minute, l'offre est périmée (docs/FINDAY.md §12). */
export const DUREE_VIE_APPEL_SECONDES = 60;

/** Corps commun des envois : priorité haute pour réveiller le téléphone en veille. */
async function poster(
  compte: CompteService,
  destinataire: { token: string } | { topic: string },
  donnees: Record<string, string>,
  recuperer: typeof fetch,
  maintenant: number,
  dureeVieSecondes: number,
): Promise<Response> {
  const acces = await jetonAcces(compte, recuperer, maintenant);
  return recuperer(`https://fcm.googleapis.com/v1/projects/${compte.project_id}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${acces}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: { ...destinataire, data: donnees, android: { priority: "HIGH", ttl: `${dureeVieSecondes}s` } },
    }),
  });
}

/**
 * Envoie un message de données à un appareil. Retourne vrai si le jeton est
 * mort (application désinstallée, données effacées) : l'appelant l'oublie.
 */
export async function envoyerFcm(
  compte: CompteService,
  jeton: string,
  donnees: Record<string, string>,
  recuperer: typeof fetch,
  maintenant: number,
  dureeVieSecondes: number = DUREE_VIE_FCM_DEFAUT,
): Promise<{ jetonMort: boolean; erreur?: string }> {
  const reponse = await poster(compte, { token: jeton }, donnees, recuperer, maintenant, dureeVieSecondes);
  if (reponse.ok) return { jetonMort: false };
  const texte = await reponse.text().catch(() => "");
  return { jetonMort: reponse.status === 404 || texte.includes("UNREGISTERED"), erreur: codeErreurFcm(reponse.status, texte) };
}

/**
 * Code du refus de Google (SENDER_ID_MISMATCH, THIRD_PARTY_AUTH_ERROR…), sans
 * rien d'autre de la réponse : c'est lui qui dit si la clé du serveur et
 * l'application appartiennent au même projet Firebase. Jamais le jeton.
 */
export function codeErreurFcm(statut: number, texte: string): string {
  try {
    const e = (JSON.parse(texte) as { error?: { status?: string; details?: { errorCode?: string; reason?: string }[] } }).error;
    // « reason » distingue SERVICE_DISABLED (API Cloud Messaging non activée dans le projet) d'un simple PERMISSION_DENIED.
    const code = e?.details?.find((d) => d.errorCode)?.errorCode ?? e?.details?.find((d) => d.reason)?.reason ?? e?.status;
    if (code && /^[A-Z_]{3,40}$/.test(code)) return code;
  } catch {
    // Réponse qui n'est pas du JSON : le statut HTTP suffit.
  }
  return `HTTP_${statut}`;
}

/**
 * Envoie un message de données à tous les appareils abonnés à un sujet : une
 * seule sous-requête, quel que soit leur nombre (les Workers gratuits en
 * accordent 50 par requête). Retourne vrai si Firebase a accepté le message.
 */
export async function envoyerFcmSujet(
  compte: CompteService,
  sujet: string,
  donnees: Record<string, string>,
  recuperer: typeof fetch,
  maintenant: number,
  dureeVieSecondes: number = DUREE_VIE_FCM_DEFAUT,
): Promise<boolean> {
  const reponse = await poster(compte, { topic: sujet }, donnees, recuperer, maintenant, dureeVieSecondes);
  if (!reponse.ok) await reponse.text().catch(() => "");
  return reponse.ok;
}
