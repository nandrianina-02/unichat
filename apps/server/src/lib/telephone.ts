import { afficherTelephone } from "@unichat/shared";
import { enregistrerEmpreinte } from "./decouverte";
import type { Bindings } from "../types";
import { compteTelephone } from "./profils";
import { Refus, refus } from "./erreurs";
import { demanderCode, ErreurMess, verifierCode, type ConfigMess } from "./mess";

/*
 * Le numéro de téléphone du profil. Mess envoie le code et le vérifie ;
 * UniChat ne garde que l'identifiant de la demande, le temps de la saisie.
 */

export function configurationMess(env: Bindings): ConfigMess {
  if (!env.MESS_URL || !env.MESS_CLE) {
    throw new Refus(503, "sms_indisponible", "La vérification par SMS n'est pas encore configurée sur ce serveur.", "sms_non_configure");
  }
  return { url: env.MESS_URL, cle: env.MESS_CLE };
}

/** Par la liaison de service quand elle existe (production), sinon par le réseau (tests, local). */
export function versMess(env: Bindings, recuperer: typeof fetch): typeof fetch {
  const liaison = env.MESS;
  return liaison ? (entree, init) => liaison.fetch(entree, init) : recuperer;
}

/** Ce que Mess refuse se dit en mots d'UniChat ; une panne de Mess n'est pas la faute de la personne. */
function traduire(e: unknown): never {
  if (!(e instanceof ErreurMess)) throw e;
  // La cause exacte va au journal du Worker ; la personne reçoit un message simple.
  console.warn("Mess a refusé :", e.statut, e.code, e.message);
  if (e.statut === 429) throw new Refus(429, "trop_de_demandes", "Trop de codes demandés pour ce numéro. Réessayez dans quelques minutes.", "trop_de_codes");
  if (e.code === "numero") throw refus.requete("Ce numéro ne peut pas recevoir de SMS : il faut un mobile malgache.", "numero_sans_sms");
  throw new Refus(503, "sms_indisponible", "L'envoi de SMS est momentanément indisponible. Réessayez plus tard.");
}

export interface Verification {
  numero: string;
  expireLe: number;
}

/** La vérification en cours, si elle n'a pas expiré. */
export async function verificationEnCours(db: D1Database, utilisateurId: string, maintenant: number): Promise<Verification | null> {
  const v = await db
    .prepare("SELECT numero, expire_le FROM verifications_telephone WHERE utilisateur_id = ?1 AND expire_le > ?2")
    .bind(utilisateurId, maintenant)
    .first<{ numero: string; expire_le: number }>();
  return v ? { numero: v.numero, expireLe: v.expire_le } : null;
}

/** Deux SIM : le principal et un second numéro. */
const MAX_NUMEROS = 2;

/** Les numéros vérifiés du compte, le principal d'abord. */
export async function numerosDe(db: D1Database, utilisateurId: string): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT numero FROM telephones_comptes WHERE utilisateur_id = ?1 ORDER BY principal DESC, verifie_le")
    .bind(utilisateurId)
    .all<{ numero: string }>();
  return results.map((r) => r.numero);
}

/** Enregistre la demande de code ; `secondaire` dit si le numéro viendra en plus du principal. */
async function demander(env: Bindings, recuperer: typeof fetch, utilisateurId: string, numero: string, maintenant: number, secondaire: boolean) {
  const demande = await demanderCode(versMess(env, recuperer), configurationMess(env), numero).catch(traduire);
  await env.DB.prepare(
    `INSERT INTO verifications_telephone (utilisateur_id, numero, demande_mess, expire_le, secondaire) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (utilisateur_id) DO UPDATE SET numero = ?2, demande_mess = ?3, expire_le = ?4, secondaire = ?5`,
  )
    .bind(utilisateurId, numero, demande.id, Math.min(demande.expireLe, maintenant + 10 * 60_000), secondaire ? 1 : 0)
    .run();
}

export async function demanderVerification(
  env: Bindings,
  recuperer: typeof fetch,
  utilisateurId: string,
  numero: string,
  maintenant: number,
): Promise<void> {
  configurationMess(env);
  const actuel = await env.DB.prepare("SELECT telephone FROM utilisateurs WHERE id = ?1").bind(utilisateurId).first<{ telephone: string | null }>();
  if (actuel?.telephone === numero) throw refus.requete(`Le ${afficherTelephone(numero)} est déjà votre numéro.`, "numero_deja_le_votre");
  await exigerNumeroLibre(env.DB, numero, utilisateurId);
  await demander(env, recuperer, utilisateurId, numero, maintenant, false);
}

/** Les refus du second numéro sont dits avant d'envoyer un SMS, pour ne pas dépenser un code pour rien. */
async function exigerPlaceSecondaire(db: D1Database, utilisateurId: string, numero: string): Promise<void> {
  const proprietaire = await db
    .prepare("SELECT utilisateur_id FROM telephones_comptes WHERE numero = ?1")
    .bind(numero)
    .first<{ utilisateur_id: string }>();
  if (proprietaire?.utilisateur_id === utilisateurId) throw refus.requete(`Le ${afficherTelephone(numero)} est déjà un numéro de votre compte.`, "numero_deja_au_compte");
  if (proprietaire) throw refus.conflit("Ce numéro est déjà rattaché à un autre compte UniChat.", "numero_autre_compte");
  const mes = await numerosDe(db, utilisateurId);
  if (mes.length === 0) throw refus.requete("Ajoutez d'abord votre numéro principal.", "numero_principal_requis");
  if (mes.length >= MAX_NUMEROS) throw refus.requete("Votre compte a déjà deux numéros. Retirez-en un avant d'en ajouter un autre.", "numeros_max");
}

export async function demanderVerificationSecondaire(
  env: Bindings,
  recuperer: typeof fetch,
  utilisateurId: string,
  numero: string,
  maintenant: number,
): Promise<void> {
  configurationMess(env);
  await exigerPlaceSecondaire(env.DB, utilisateurId, numero);
  await demander(env, recuperer, utilisateurId, numero, maintenant, true);
}

const RAISONS = {
  expire: "Le code a expiré. Demandez-en un nouveau.",
  trop_d_essais: "Trop d'essais : ce code est bloqué. Demandez-en un nouveau.",
  deja_utilise: "Ce code a déjà servi. Demandez-en un nouveau.",
} as const;

const CODES_RAISONS: Record<keyof typeof RAISONS, string> = {
  expire: "code_sms_expire",
  trop_d_essais: "code_sms_bloque",
  deja_utilise: "code_sms_deja_utilise",
};

/** Vérifie le code de la demande en cours (principale ou secondaire) et rend son numéro. */
async function verifierSaisie(
  env: Bindings,
  recuperer: typeof fetch,
  utilisateurId: string,
  code: string,
  maintenant: number,
  secondaire: boolean,
): Promise<string> {
  const config = configurationMess(env);
  const v = await env.DB.prepare(
    "SELECT numero, demande_mess FROM verifications_telephone WHERE utilisateur_id = ?1 AND expire_le > ?2 AND secondaire = ?3",
  )
    .bind(utilisateurId, maintenant, secondaire ? 1 : 0)
    .first<{ numero: string; demande_mess: string }>();
  if (!v) throw refus.requete("Aucune vérification en cours, ou elle a expiré. Demandez un nouveau code.", "verification_expiree");

  const r = await verifierCode(versMess(env, recuperer), config, v.demande_mess, code).catch(traduire);
  if (!r.valide) {
    if (r.raison === "incorrect") {
      const reste = r.essaisRestants ?? 0;
      throw refus.requete(`Code incorrect. ${reste > 0 ? `Encore ${reste} essai${reste > 1 ? "s" : ""}.` : "Demandez un nouveau code."}`, "code_sms_incorrect", {
        essaisRestants: reste,
      });
    }
    await env.DB.prepare("DELETE FROM verifications_telephone WHERE utilisateur_id = ?1").bind(utilisateurId).run();
    throw refus.requete(RAISONS[r.raison], CODES_RAISONS[r.raison]);
  }
  return v.numero;
}

/**
 * Si le compte n'a plus de numéro principal mais garde un secondaire, celui-ci
 * le devient : `utilisateurs.telephone` doit rester renseigné tant que le
 * compte a un numéro (les clients existants ne lisent que lui).
 */
function promouvoirSecondaire(db: D1Database, utilisateurId: string): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `UPDATE telephones_comptes SET principal = 1
         WHERE utilisateur_id = ?1 AND principal = 0
           AND NOT EXISTS (SELECT 1 FROM telephones_comptes WHERE utilisateur_id = ?1 AND principal = 1)`,
      )
      .bind(utilisateurId),
    db
      .prepare("UPDATE utilisateurs SET telephone = (SELECT numero FROM telephones_comptes WHERE utilisateur_id = ?1 AND principal = 1) WHERE id = ?1")
      .bind(utilisateurId),
  ];
}

/**
 * Le code saisi. Juste, le numéro passe sur ce compte ; s'il était sur un
 * autre, il le quitte : un numéro appartient à qui le détient aujourd'hui.
 * Il remplace le principal ; l'éventuel second numéro reste en place.
 */
export async function confirmerVerification(
  env: Bindings,
  recuperer: typeof fetch,
  utilisateurId: string,
  code: string,
  maintenant: number,
): Promise<string> {
  const numero = await verifierSaisie(env, recuperer, utilisateurId, code, maintenant, false);
  await exigerNumeroLibre(env.DB, numero, utilisateurId);
  const ancien = await env.DB.prepare("SELECT utilisateur_id FROM telephones_comptes WHERE numero = ?1").bind(numero).first<{ utilisateur_id: string }>();
  const perdant = ancien && ancien.utilisateur_id !== utilisateurId ? ancien.utilisateur_id : null;
  const db = env.DB;
  await db.batch([
    // L'ancien principal sort du compte.
    db.prepare("DELETE FROM telephones_comptes WHERE utilisateur_id = ?1 AND principal = 1 AND numero <> ?2").bind(utilisateurId, numero),
    db.prepare("UPDATE utilisateurs SET telephone = NULL WHERE telephone = ?1 AND id <> ?2").bind(numero, utilisateurId),
    db.prepare("DELETE FROM telephones_comptes WHERE numero = ?1 AND utilisateur_id <> ?2").bind(numero, utilisateurId),
    // Si le numéro était déjà le second du compte, il devient simplement le principal.
    db
      .prepare(
        `INSERT INTO telephones_comptes (numero, utilisateur_id, principal, verifie_le) VALUES (?1, ?2, 1, ?3)
         ON CONFLICT (numero) DO UPDATE SET principal = 1, verifie_le = excluded.verifie_le`,
      )
      .bind(numero, utilisateurId, maintenant),
    db.prepare("UPDATE utilisateurs SET telephone = ?1 WHERE id = ?2").bind(numero, utilisateurId),
    db.prepare("DELETE FROM verifications_telephone WHERE utilisateur_id = ?1").bind(utilisateurId),
    ...(perdant ? promouvoirSecondaire(db, perdant) : []),
  ]);
  // Découverte par Finday : seules restent les empreintes des numéros que le compte détient encore.
  await db
    .prepare(
      `DELETE FROM empreintes_telephone WHERE utilisateur_id = ?1
         AND numero NOT IN (SELECT numero FROM telephones_comptes WHERE utilisateur_id = ?1)`,
    )
    .bind(utilisateurId)
    .run();
  await enregistrerEmpreinte(db, utilisateurId, numero);
  return numero;
}

/** Le code du second numéro, juste : le numéro s'ajoute au compte sans toucher au principal. */
export async function ajouterTelephoneSecondaire(
  env: Bindings,
  recuperer: typeof fetch,
  utilisateurId: string,
  code: string,
  maintenant: number,
): Promise<string> {
  const numero = await verifierSaisie(env, recuperer, utilisateurId, code, maintenant, true);
  const db = env.DB;
  // Le plafond est tenu dans l'insertion même : deux validations simultanées ne le dépasseraient pas.
  let ajout;
  try {
    ajout = await db
      .prepare(
        `INSERT INTO telephones_comptes (numero, utilisateur_id, principal, verifie_le)
         SELECT ?1, ?2, 0, ?3
         WHERE (SELECT COUNT(*) FROM telephones_comptes WHERE utilisateur_id = ?2) BETWEEN 1 AND ?4`,
      )
      .bind(numero, utilisateurId, maintenant, MAX_NUMEROS - 1)
      .run();
  } catch (erreur) {
    if (String(erreur).includes("UNIQUE")) throw refus.conflit("Ce numéro est déjà rattaché à un autre compte UniChat.", "numero_autre_compte");
    throw erreur;
  }
  if (ajout.meta.changes === 0) {
    throw refus.requete("Votre compte a déjà deux numéros, ou n'a pas encore de numéro principal.", "numero_secondaire_impossible");
  }
  await db.prepare("DELETE FROM verifications_telephone WHERE utilisateur_id = ?1").bind(utilisateurId).run();
  await enregistrerEmpreinte(db, utilisateurId, numero);
  return numero;
}

/** Retire un numéro secondaire et son empreinte ; rend faux s'il n'était pas au compte. */
export async function retirerTelephoneSecondaire(db: D1Database, utilisateurId: string, numero: string): Promise<boolean> {
  const l = await db
    .prepare("SELECT principal FROM telephones_comptes WHERE numero = ?1 AND utilisateur_id = ?2")
    .bind(numero, utilisateurId)
    .first<{ principal: number }>();
  if (!l) return false;
  if (l.principal === 1) throw refus.requete("Le numéro principal ne se retire pas ici : il se remplace ou se retire depuis les réglages du numéro.", "numero_principal_ici");
  await db.batch([
    db.prepare("DELETE FROM telephones_comptes WHERE numero = ?1 AND utilisateur_id = ?2").bind(numero, utilisateurId),
    db.prepare("DELETE FROM empreintes_telephone WHERE numero = ?1 AND utilisateur_id = ?2").bind(numero, utilisateurId),
  ]);
  return true;
}

/**
 * Un numéro qui ouvre un compte sans Google en est la seule clé : le lui
 * prendre fermerait ce compte pour toujours. Qui détient ce numéro se
 * connecte plutôt avec lui.
 */
async function exigerNumeroLibre(db: D1Database, numero: string, utilisateurId: string): Promise<void> {
  const titulaire = await db
    .prepare("SELECT google_sub FROM utilisateurs WHERE telephone = ?1 AND id <> ?2")
    .bind(numero, utilisateurId)
    .first<{ google_sub: string }>();
  if (titulaire && compteTelephone(titulaire.google_sub)) {
    throw refus.conflit("Ce numéro sert déjà à se connecter à un autre compte UniChat. Connectez-vous avec lui.", "numero_connexion_autre_compte");
  }
}

// --- Inscription et connexion par numéro -------------------------------------------------

/** Durée d'une demande de connexion : celle du code chez Mess. */
const DUREE_CONNEXION = 10 * 60_000;

/** Même réponse que le numéro ait un compte ou non : la page ne dit pas qui est inscrit. */
export async function demanderConnexion(
  env: Bindings,
  recuperer: typeof fetch,
  numero: string,
  maintenant: number,
): Promise<{ demande: string; expireLe: number }> {
  const config = configurationMess(env);
  const reponse = await demanderCode(versMess(env, recuperer), config, numero).catch(traduire);
  const id = crypto.randomUUID();
  const expireLe = Math.min(reponse.expireLe, maintenant + DUREE_CONNEXION);
  await env.DB.prepare("INSERT INTO connexions_telephone (id, numero, demande_mess, expire_le) VALUES (?1, ?2, ?3, ?4)")
    .bind(id, numero, reponse.id, expireLe)
    .run();
  return { demande: id, expireLe };
}

/** Le code juste, le numéro est prouvé : il reste à ouvrir (ou créer) son compte. Rend le numéro. */
export async function confirmerConnexion(env: Bindings, recuperer: typeof fetch, demande: string, code: string, maintenant: number): Promise<string> {
  const config = configurationMess(env);
  const d = await env.DB.prepare("SELECT numero, demande_mess FROM connexions_telephone WHERE id = ?1 AND expire_le > ?2")
    .bind(demande, maintenant)
    .first<{ numero: string; demande_mess: string }>();
  if (!d) throw refus.requete("Cette demande a expiré. Demandez un nouveau code.", "demande_expiree");
  const r = await verifierCode(versMess(env, recuperer), config, d.demande_mess, code).catch(traduire);
  if (!r.valide) {
    if (r.raison === "incorrect") {
      const reste = r.essaisRestants ?? 0;
      throw refus.requete(`Code incorrect. ${reste > 0 ? `Encore ${reste} essai${reste > 1 ? "s" : ""}.` : "Demandez un nouveau code."}`, "code_sms_incorrect", {
        essaisRestants: reste,
      });
    }
    await env.DB.prepare("DELETE FROM connexions_telephone WHERE id = ?1").bind(demande).run();
    throw refus.requete(RAISONS[r.raison], CODES_RAISONS[r.raison]);
  }
  // Usage unique : la demande disparaît avec la connexion.
  await env.DB.prepare("DELETE FROM connexions_telephone WHERE id = ?1").bind(demande).run();
  return d.numero;
}

/** Retire le numéro principal ; un éventuel second numéro prend sa place. */
export async function retirerTelephone(db: D1Database, utilisateurId: string): Promise<boolean> {
  const u = await db
    .prepare("SELECT google_sub, telephone FROM utilisateurs WHERE id = ?1")
    .bind(utilisateurId)
    .first<{ google_sub: string; telephone: string | null }>();
  if (u && compteTelephone(u.google_sub)) {
    throw refus.requete("Ce numéro sert à vous connecter : il ne peut pas être retiré. Vous pouvez le remplacer par un autre.", "numero_connexion_non_retirable");
  }
  if (!u?.telephone) {
    await db.prepare("DELETE FROM verifications_telephone WHERE utilisateur_id = ?1").bind(utilisateurId).run();
    return false;
  }
  await db.batch([
    db.prepare("DELETE FROM telephones_comptes WHERE numero = ?1 AND utilisateur_id = ?2").bind(u.telephone, utilisateurId),
    db.prepare("DELETE FROM empreintes_telephone WHERE numero = ?1 AND utilisateur_id = ?2").bind(u.telephone, utilisateurId),
    db.prepare("DELETE FROM verifications_telephone WHERE utilisateur_id = ?1").bind(utilisateurId),
    db.prepare("UPDATE utilisateurs SET telephone = NULL WHERE id = ?1").bind(utilisateurId),
    ...promouvoirSecondaire(db, utilisateurId),
  ]);
  return true;
}
