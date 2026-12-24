import { Hono } from "hono";
import {
  schemaConnexionNatif,
  schemaConnexionTelephone,
  schemaDemandeConnexionTelephone,
  type DemandeConnexionTelephone,
  type NonceNatif,
  type SessionNatif,
} from "@unichat/shared";
import { getCookie } from "hono/cookie";
import { trouverOuCreerCompte, trouverOuCreerCompteTelephone } from "../lib/comptes";
import { fermerConnexions } from "../lib/connexions";
import { aleatoire, defiPkce, empreinte } from "../lib/crypto";
import { autoriser } from "../lib/limites";
import { nomAppareil } from "../lib/appareil";
import {
  ErreurAdresseNonVerifiee,
  echangerCode,
  urlAutorisation,
  verifierJetonIdentite,
  type ConfigGoogle,
} from "../lib/google";
import { Refus, refus } from "../lib/erreurs";
import { creerSession, revoquer } from "../lib/sessions";
import { confirmerConnexion, demanderConnexion } from "../lib/telephone";
import type { AppEnv } from "../types";
import { connexionQr } from "./connexion-qr";
import { exigerSession } from "./garde";
import { COOKIE_ETAT, COOKIE_SESSION, MINUTE, corpsJson, effacerCookie, ip, lieu, limiter, poserCookie, poserCookieSession } from "./outils";

const DUREE_ETAT = 10 * MINUTE;

export const auth = new Hono<AppEnv>();
auth.route("/qr", connexionQr);

function configuration(env: AppEnv["Bindings"]): ConfigGoogle | null {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
}

function redirection(url: string): string {
  return `${new URL(url).origin}/api/auth/google/rappel`;
}

// Ces deux routes sont ouvertes par une navigation, pas par un appel de
// l'application : les erreurs reviennent donc à la page d'accueil, avec un
// code que l'interface traduit.

auth.get("/google", async (c) => {
  const maintenant = c.get("deps").maintenant();
  const config = configuration(c.env);
  if (!config) return c.redirect("/?erreur=configuration", 302);
  const limite = await autoriser(c.env.DB, `connexion:${ip(c)}`, 20, 10 * MINUTE, maintenant);
  if (!limite.ok) return c.redirect("/?erreur=trop_de_demandes", 302);

  const etat = aleatoire(32);
  const verificateur = aleatoire(32);
  const nonce = aleatoire(16);
  await c.env.DB.prepare(
    "INSERT INTO etats_oauth (etat_hash, verificateur, nonce, plateforme, cree_le) VALUES (?1, ?2, ?3, 'web', ?4)",
  )
    .bind(await empreinte(etat), verificateur, nonce, maintenant)
    .run();

  // Le `state` est aussi lié à ce navigateur : une adresse de retour forgée
  // par un tiers (avec son propre code) ne pourra pas ouvrir sa session ici.
  poserCookie(c, COOKIE_ETAT, etat, DUREE_ETAT);
  return c.redirect(
    urlAutorisation(config, { redirection: redirection(c.req.url), etat, nonce, defi: await defiPkce(verificateur) }),
    302,
  );
});

auth.get("/google/rappel", async (c) => {
  const { recuperer, maintenant: horloge } = c.get("deps");
  const maintenant = horloge();
  const echec = (code: string) => {
    effacerCookie(c, COOKIE_ETAT);
    return c.redirect(`/?erreur=${code}`, 302);
  };

  const config = configuration(c.env);
  if (!config) return echec("configuration");
  const limite = await autoriser(c.env.DB, `rappel:${ip(c)}`, 30, 10 * MINUTE, maintenant);
  if (!limite.ok) return echec("trop_de_demandes");
  if (c.req.query("error")) return echec("connexion_annulee");

  const etat = c.req.query("state");
  const code = c.req.query("code");
  const etatNavigateur = getCookie(c, COOKIE_ETAT, "host");
  if (!etat || !code || !etatNavigateur || etatNavigateur !== etat) return echec("etat_invalide");

  // Usage unique : la ligne est supprimée dès la lecture.
  const attente = await c.env.DB.prepare(
    "DELETE FROM etats_oauth WHERE etat_hash = ?1 RETURNING verificateur, nonce, cree_le",
  )
    .bind(await empreinte(etat))
    .first<{ verificateur: string; nonce: string; cree_le: number }>();
  if (!attente || maintenant - attente.cree_le > DUREE_ETAT) return echec("etat_invalide");

  let identite;
  try {
    const jetonIdentite = await echangerCode(recuperer, config, {
      code,
      redirection: redirection(c.req.url),
      verificateur: attente.verificateur,
    });
    identite = await verifierJetonIdentite(recuperer, config, jetonIdentite, attente.nonce, maintenant);
  } catch (erreur) {
    console.warn("connexion Google refusée :", erreur instanceof Error ? erreur.message : String(erreur));
    return echec(erreur instanceof ErreurAdresseNonVerifiee ? "email_non_verifie" : "google");
  }

  const utilisateurId = await trouverOuCreerCompte(c.env.DB, recuperer, identite, maintenant);
  const suspension = await c.env.DB.prepare("SELECT suspendu_le FROM utilisateurs WHERE id = ?1").bind(utilisateurId).first<{ suspendu_le: number | null }>();
  if (suspension?.suspendu_le) return echec("compte_suspendu");
  const { jeton } = await creerSession(
    c.env.DB,
    { utilisateurId, plateforme: "web", appareil: nomAppareil(c.req.header("User-Agent")), ...lieu(c) },
    maintenant,
  );
  effacerCookie(c, COOKIE_ETAT);
  poserCookieSession(c, jeton);
  return c.redirect("/", 302);
});

// --- Application Android native -------------------------------------------
// Le système Android interroge Google et rend un jeton d'identité : pas de
// redirection ni de cookie. Le serveur fournit le nonce, le vérifie dans le
// jeton comme pour le web, et répond par un jeton de session que
// l'application présente ensuite en `Authorization: Bearer`.

auth.post("/natif/nonce", async (c) => {
  const maintenant = c.get("deps").maintenant();
  if (!configuration(c.env)) throw new Refus(503, "configuration", "La connexion Google n'est pas configurée.");
  await limiter(c, `connexion:${ip(c)}`, 20, 10 * MINUTE);

  const etat = aleatoire(32);
  const nonce = aleatoire(16);
  // Pas de PKCE ici : aucun code n'est échangé, Google rend le jeton à l'appareil.
  await c.env.DB.prepare(
    "INSERT INTO etats_oauth (etat_hash, verificateur, nonce, plateforme, cree_le) VALUES (?1, '', ?2, 'android', ?3)",
  )
    .bind(await empreinte(etat), nonce, maintenant)
    .run();
  return c.json<NonceNatif>({ etat, nonce });
});

auth.post("/natif", async (c) => {
  const { recuperer, maintenant: horloge } = c.get("deps");
  const maintenant = horloge();
  const config = configuration(c.env);
  if (!config) throw new Refus(503, "configuration", "La connexion Google n'est pas configurée.");
  await limiter(c, `rappel:${ip(c)}`, 30, 10 * MINUTE);
  const demande = await corpsJson(c, schemaConnexionNatif);

  // Usage unique, et seulement un état délivré à l'application native.
  const attente = await c.env.DB.prepare(
    "DELETE FROM etats_oauth WHERE etat_hash = ?1 AND plateforme = 'android' RETURNING nonce, cree_le",
  )
    .bind(await empreinte(demande.etat))
    .first<{ nonce: string; cree_le: number }>();
  if (!attente || maintenant - attente.cree_le > DUREE_ETAT) {
    throw new Refus(400, "etat_invalide", "La connexion a expiré. Réessayez.");
  }

  let identite;
  try {
    identite = await verifierJetonIdentite(recuperer, config, demande.jeton, attente.nonce, maintenant);
  } catch (erreur) {
    console.warn("connexion Google native refusée :", erreur instanceof Error ? erreur.message : String(erreur));
    if (erreur instanceof ErreurAdresseNonVerifiee) {
      throw new Refus(401, "email_non_verifie", "Votre adresse Google n'est pas vérifiée.");
    }
    throw new Refus(401, "google", "Google n'a pas confirmé votre identité. Réessayez.");
  }

  const utilisateurId = await trouverOuCreerCompte(c.env.DB, recuperer, identite, maintenant);
  const suspension = await c.env.DB.prepare("SELECT suspendu_le FROM utilisateurs WHERE id = ?1").bind(utilisateurId).first<{ suspendu_le: number | null }>();
  if (suspension?.suspendu_le) throw new Refus(403, "compte_suspendu", "Ce compte est suspendu.");
  const { jeton } = await creerSession(
    c.env.DB,
    { utilisateurId, plateforme: "android", appareil: demande.appareil, ...lieu(c) },
    maintenant,
  );
  return c.json<SessionNatif>({ jeton });
});

// --- Numéro de téléphone (web et application native) ------------------------------------
// Inscription et connexion ne font qu'un : le numéro prouvé par le code SMS
// ouvre son compte, ou en crée un. Rien ne dit avant le code si le numéro
// est déjà inscrit.

auth.post("/telephone", async (c) => {
  const { numero } = await corpsJson(c, schemaDemandeConnexionTelephone);
  // Chaque code coûte un SMS : limites par adresse et par numéro visé.
  await limiter(c, `connexion-tel:${ip(c)}`, 10, 10 * MINUTE);
  await limiter(c, `connexion-tel-numero:${numero}`, 5, 60 * MINUTE);
  const { demande, expireLe } = await demanderConnexion(c.env, c.get("deps").recuperer, numero, c.get("deps").maintenant());
  return c.json<DemandeConnexionTelephone>({ demande, numero, expireLe });
});

auth.post("/telephone/verifier", async (c) => {
  const { demande, code, appareil } = await corpsJson(c, schemaConnexionTelephone);
  // Sur le web, la session part en cookie : la demande doit venir d'UniChat
  // lui-même, pas d'une page tierce qui ouvrirait sa propre session ici.
  if (!appareil && c.req.header("Origin") !== new URL(c.req.url).origin) throw refus.interdit("Origine refusée.", "origine_refusee");
  await limiter(c, `connexion-tel-code:${ip(c)}`, 30, 10 * MINUTE);
  const { recuperer, maintenant: horloge } = c.get("deps");
  const maintenant = horloge();
  const numero = await confirmerConnexion(c.env, recuperer, demande, code, maintenant);

  const utilisateurId = await trouverOuCreerCompteTelephone(c.env.DB, numero, maintenant);
  const suspension = await c.env.DB.prepare("SELECT suspendu_le FROM utilisateurs WHERE id = ?1").bind(utilisateurId).first<{ suspendu_le: number | null }>();
  if (suspension?.suspendu_le) throw new Refus(403, "compte_suspendu", "Ce compte est suspendu.");
  const { jeton } = await creerSession(
    c.env.DB,
    {
      utilisateurId,
      plateforme: appareil ? "android" : "web",
      appareil: appareil ?? nomAppareil(c.req.header("User-Agent")),
      ...lieu(c),
    },
    maintenant,
  );
  if (appareil) return c.json<SessionNatif>({ jeton });
  poserCookieSession(c, jeton);
  return c.body(null, 204);
});

auth.post("/deconnexion", exigerSession, async (c) => {
  const session = c.get("session");
  await revoquer(c.env.DB, session, "deconnexion", c.get("deps").maintenant());
  await fermerConnexions(c.env, session.utilisateur_id, [session.id]);
  effacerCookie(c, COOKIE_SESSION);
  return c.body(null, 204);
});
