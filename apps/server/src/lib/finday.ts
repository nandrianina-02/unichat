import {
  ALERTE_ECRITURES_JOUR_FINDAY,
  MOTIFS_ECHEC_FINDAY,
  type MotifEchecFinday,
  type ResultatCommandeFinday,
  ALERTE_STOCKAGE_FINDAY,
  BUDGET_OCTETS_FINDAY,
  DUREE_COMMANDE_FINDAY,
  DUREE_PLANTAGES_FINDAY,
  MAX_PLANTAGES_FINDAY,
  QUOTA_BLOCS_FINDAY,
  QUOTA_OCTETS_FINDAY,
  LIMITE_ECRITURES_JOUR_D1,
  SUJET_ANNONCES_FINDAY,
  type AnnonceFinday,
  type EvenementFinday,
  type NiveauQuota,
  type PeriodeFinday,
  type PublicationFinday,
  type AnnonceFindayAdmin,
  type AppareilFinday,
  type CommandeFinday,
  type ConfigFinday,
  type EtatCommandeFinday,
  type GrosCompteFinday,
  type GroupePlantageFinday,
  type MetaBlocFinday,
  type NouvelleAnnonceFinday,
  type PlantageFinday,
  type ReglagesFinday,
  type SuiviCommandeFinday,
  type UtilisateurFinday,
  type AppareilFindayAdmin,
  type TableauFinday,
  type TypeSyncFinday,
  type VersionPubliee,
} from "@unichat/shared";
import { z } from "zod";
import type { AvisFinday } from "../temps-reel/boite";
import type { Bindings } from "../types";
import { Refus } from "./erreurs";
import { envoyerFcm, envoyerFcmSujet, lireCompteService } from "./fcm";

/*
 * Finday : configuration à distance, annonces, copies chiffrées et commandes.
 * Contrat : docs/FINDAY.md. Le serveur ne déchiffre jamais rien ici : il range
 * des blocs opaques et des métadonnées neutres.
 */

const HEURE = 60 * 60 * 1000;
const JOUR = 24 * HEURE;
/** Un appareil déjà connu n'est réécrit qu'au bout de ce délai (100 000 écritures par jour sur l'offre gratuite de D1). */
const RAFRAICHISSEMENT_APPAREIL = 12 * HEURE;
const DUREE_ANNONCE = 90 * JOUR;
const APPAREIL_ACTIF = 30 * JOUR;
/** Adresse de la dernière version publiée de Finday. */
export const ADRESSE_VERSION_FINDAY = "https://github.com/nandrianina-02/Finday/releases/download/stable/version.json";

// --- Réglages ------------------------------------------------------------------------

const DEFAUTS_REGLAGES: ConfigFinday = { versionMin: 0, messagerieInternet: true, syncWeb: true };

export async function lireConfig(db: D1Database): Promise<ConfigFinday> {
  const { results } = await db.prepare("SELECT cle, valeur FROM finday_reglages").all<{ cle: string; valeur: string }>();
  const valeurs = new Map(results.map((r) => [r.cle, r.valeur]));
  const entier = Number(valeurs.get("version_min"));
  return {
    versionMin: valeurs.has("version_min") && Number.isInteger(entier) && entier >= 0 ? entier : DEFAUTS_REGLAGES.versionMin,
    messagerieInternet: valeurs.has("messagerie_internet") ? valeurs.get("messagerie_internet") === "1" : DEFAUTS_REGLAGES.messagerieInternet,
    syncWeb: valeurs.has("sync_web") ? valeurs.get("sync_web") === "1" : DEFAUTS_REGLAGES.syncWeb,
  };
}

/** Écrit les seuls réglages fournis ; retourne la configuration résultante. */
export async function ecrireReglages(db: D1Database, r: ReglagesFinday, maintenant: number): Promise<ConfigFinday> {
  const lignes: [string, string][] = [];
  if (r.versionMin !== undefined) lignes.push(["version_min", String(r.versionMin)]);
  if (r.messagerieInternet !== undefined) lignes.push(["messagerie_internet", r.messagerieInternet ? "1" : "0"]);
  if (r.syncWeb !== undefined) lignes.push(["sync_web", r.syncWeb ? "1" : "0"]);
  if (r.seuilStockage !== undefined) lignes.push(["seuil_stockage", String(r.seuilStockage)]);
  if (r.seuilEcritures !== undefined) lignes.push(["seuil_ecritures", String(r.seuilEcritures)]);
  if (lignes.length > 0) {
    await db.batch(
      lignes.map(([cle, valeur]) =>
        db
          .prepare("INSERT INTO finday_reglages (cle, valeur, maj_le) VALUES (?1, ?2, ?3) ON CONFLICT (cle) DO UPDATE SET valeur = excluded.valeur, maj_le = excluded.maj_le")
          .bind(cle, valeur, maintenant),
      ),
    );
  }
  return lireConfig(db);
}

/**
 * Seuils d'alerte des quotas, réglables depuis l'administration. Ils ne font
 * pas partie de ConfigFinday : celle-ci est lue par les téléphones, que ces
 * seuils ne concernent pas.
 */
export async function lireSeuils(db: D1Database): Promise<{ seuilStockage: number; seuilEcritures: number }> {
  const { results } = await db
    .prepare("SELECT cle, valeur FROM finday_reglages WHERE cle IN ('seuil_stockage', 'seuil_ecritures')")
    .all<{ cle: string; valeur: string }>();
  const valeurs = new Map(results.map((r) => [r.cle, Number(r.valeur)]));
  const stockage = valeurs.get("seuil_stockage");
  const ecritures = valeurs.get("seuil_ecritures");
  return {
    seuilStockage: stockage !== undefined && Number.isInteger(stockage) && stockage >= 10 && stockage <= 100 ? stockage : Math.round(ALERTE_STOCKAGE_FINDAY * 100),
    seuilEcritures:
      ecritures !== undefined && Number.isInteger(ecritures) && ecritures >= 1_000 && ecritures <= LIMITE_ECRITURES_JOUR_D1 ? ecritures : ALERTE_ECRITURES_JOUR_FINDAY,
  };
}

/** Normal sous 75 % du seuil, avertissement au-delà, critique une fois le seuil atteint. */
export function niveauQuota(valeur: number, seuil: number): NiveauQuota {
  if (seuil <= 0) return "normal";
  if (valeur >= seuil) return "critique";
  return valeur >= seuil * 0.75 ? "avertissement" : "normal";
}

/** Durée de chaque période d'observation du tableau de bord. */
export const DUREES_PERIODE: Record<PeriodeFinday, number> = { "24h": JOUR, "7j": 7 * JOUR, "30j": 30 * JOUR };

/** La synchronisation vers le web peut être coupée par l'administration, pour tous les comptes. */
export async function exigerSyncActive(db: D1Database): Promise<void> {
  if (!(await lireConfig(db)).syncWeb) {
    throw new Refus(503, "finday_sync_coupee", "La synchronisation de Finday vers le web est suspendue pour le moment.");
  }
}

// --- Appareils -----------------------------------------------------------------------

/** N'écrit que si une valeur change ou si la dernière écriture date de plus de 12 h. */
export async function enregistrerAppareil(
  db: D1Database,
  sessionId: string,
  utilisateurId: string,
  a: AppareilFinday,
  maintenant: number,
): Promise<boolean> {
  const actuel = await db
    .prepare("SELECT utilisateur_id, version_code, version_nom, sync_web, vu_le FROM finday_appareils WHERE session_id = ?1")
    .bind(sessionId)
    .first<{ utilisateur_id: string; version_code: number; version_nom: string; sync_web: number; vu_le: number }>();
  if (
    actuel &&
    actuel.utilisateur_id === utilisateurId &&
    actuel.version_code === a.versionCode &&
    actuel.version_nom === a.versionNom &&
    actuel.sync_web === (a.syncWeb ? 1 : 0) &&
    maintenant - actuel.vu_le < RAFRAICHISSEMENT_APPAREIL
  ) {
    return false;
  }
  await db
    .prepare(
      `INSERT INTO finday_appareils (session_id, utilisateur_id, version_code, version_nom, sync_web, vu_le)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT (session_id) DO UPDATE SET utilisateur_id = excluded.utilisateur_id, version_code = excluded.version_code,
         version_nom = excluded.version_nom, sync_web = excluded.sync_web, vu_le = excluded.vu_le`,
    )
    .bind(sessionId, utilisateurId, a.versionCode, a.versionNom, a.syncWeb ? 1 : 0, maintenant)
    .run();
  return true;
}

// --- Annonces ------------------------------------------------------------------------

interface LigneAnnonce {
  id: string;
  texte_fr: string;
  texte_en: string | null;
  texte_mg: string | null;
  lien: string | null;
  version_min: number | null;
  version_max: number | null;
  publiee_le: number;
}

function versAnnonce(l: LigneAnnonce): AnnonceFinday {
  return {
    id: l.id,
    date: l.publiee_le,
    texte: { fr: l.texte_fr, ...(l.texte_en ? { en: l.texte_en } : {}), ...(l.texte_mg ? { mg: l.texte_mg } : {}) },
    ...(l.lien ? { lien: l.lien } : {}),
    ...(l.version_min !== null ? { versionMin: l.version_min } : {}),
    ...(l.version_max !== null ? { versionMax: l.version_max } : {}),
  };
}

/** Annonces pour tous et celles qui ciblent ce compte, non retirées, des 90 derniers jours. */
export async function annoncesPour(db: D1Database, utilisateurId: string, maintenant: number): Promise<AnnonceFinday[]> {
  const { results } = await db
    .prepare(
      `SELECT id, texte_fr, texte_en, texte_mg, lien, version_min, version_max, publiee_le FROM finday_annonces
       WHERE retiree_le IS NULL AND publiee_le > ?1 AND (cible_utilisateur_id IS NULL OR cible_utilisateur_id = ?2)
       ORDER BY publiee_le DESC LIMIT 50`,
    )
    .bind(maintenant - DUREE_ANNONCE, utilisateurId)
    .all<LigneAnnonce>();
  return results.map(versAnnonce);
}

export async function annoncesAdmin(db: D1Database): Promise<AnnonceFindayAdmin[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.texte_fr, a.texte_en, a.texte_mg, a.lien, a.version_min, a.version_max, a.publiee_le, a.retiree_le,
              a.cible_utilisateur_id AS cible_id, c.nom AS cible_nom, u.nom AS auteur_nom
       FROM finday_annonces a
       LEFT JOIN utilisateurs c ON c.id = a.cible_utilisateur_id
       LEFT JOIN utilisateurs u ON u.id = a.auteur_id
       ORDER BY a.publiee_le DESC LIMIT 200`,
    )
    .all<LigneAnnonce & { retiree_le: number | null; cible_id: string | null; cible_nom: string | null; auteur_nom: string | null }>();
  return results.map((l) => ({
    ...versAnnonce(l),
    cible: l.cible_id ? { id: l.cible_id, nom: l.cible_nom ?? "Compte" } : null,
    auteurNom: l.auteur_nom,
    retireeLe: l.retiree_le,
  }));
}

export function creerAnnonce(db: D1Database, id: string, auteurId: string, a: NouvelleAnnonceFinday, maintenant: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO finday_annonces (id, texte_fr, texte_en, texte_mg, lien, cible_utilisateur_id, version_min, version_max, auteur_id, publiee_le)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    )
    .bind(id, a.texte.fr, a.texte.en ?? null, a.texte.mg ?? null, a.lien ?? null, a.cible ?? null, a.versionMin ?? null, a.versionMax ?? null, auteurId, maintenant);
}

/** Vrai si l'annonce existait et n'était pas déjà retirée. */
export async function retirerAnnonce(db: D1Database, id: string, maintenant: number): Promise<boolean> {
  const { meta } = await db.prepare("UPDATE finday_annonces SET retiree_le = ?1 WHERE id = ?2 AND retiree_le IS NULL").bind(maintenant, id).run();
  return meta.changes > 0;
}

// --- Réveil Firebase -----------------------------------------------------------------

/**
 * Réveille les appareils Finday d'un compte (sessions valables), sans contenu.
 * Sans secret FCM_COMPTE_SERVICE rien n'est envoyé et rien n'échoue ; un jeton
 * mort est oublié, comme dans la boîte aux lettres.
 */
export async function reveillerAppareils(
  env: Bindings,
  utilisateurId: string,
  donnees: Record<string, string>,
  recuperer: typeof fetch,
  maintenant: number,
): Promise<void> {
  const compte = lireCompteService(env.FCM_COMPTE_SERVICE);
  if (!compte) return;
  const { results: jetons } = await env.DB.prepare(
    `SELECT j.jeton FROM jetons_fcm j JOIN sessions s ON s.id = j.session_id
     WHERE j.utilisateur_id = ?1 AND s.revoquee_le IS NULL AND s.expire_le > ?2 LIMIT 10`,
  )
    .bind(utilisateurId, maintenant)
    .all<{ jeton: string }>();
  await Promise.allSettled(
    jetons.map(async ({ jeton }) => {
      const { jetonMort, erreur } = await envoyerFcm(compte, jeton, donnees, recuperer, maintenant);
      if (erreur) console.warn("réveil Finday refusé par Google", erreur);
      if (jetonMort) await env.DB.prepare("DELETE FROM jetons_fcm WHERE jeton = ?1").bind(jeton).run();
    }),
  );
}

export interface ResultatEssaiReveil {
  /** Projet Firebase de la clé du serveur : Finday le compare au sien (il n'a rien de secret, il figure dans l'application). */
  projet: string;
  appareils: number;
  /** Un résultat par appareil, sans le jeton : vrai si Google a accepté, sinon le code de son refus. */
  resultats: { accepte: boolean; erreur?: string }[];
}

/**
 * Réveil d'essai vers les appareils Finday du compte qui le demande. Sans lui,
 * un refus de Google reste invisible : le réveil réel part après la réponse à
 * l'expéditeur et n'a personne à qui le dire.
 */
export async function essayerReveil(
  env: Bindings,
  utilisateurId: string,
  recuperer: typeof fetch,
  maintenant: number,
): Promise<ResultatEssaiReveil | null> {
  const compte = lireCompteService(env.FCM_COMPTE_SERVICE);
  if (!compte) return null;
  const { results: jetons } = await env.DB.prepare(
    `SELECT j.jeton FROM jetons_fcm j JOIN sessions s ON s.id = j.session_id
     WHERE j.utilisateur_id = ?1 AND s.revoquee_le IS NULL AND s.expire_le > ?2 LIMIT 10`,
  )
    .bind(utilisateurId, maintenant)
    .all<{ jeton: string }>();
  const resultats = await Promise.all(
    jetons.map(async ({ jeton }) => {
      try {
        const { jetonMort, erreur } = await envoyerFcm(compte, jeton, { type: "essai" }, recuperer, maintenant, 300);
        if (jetonMort) await env.DB.prepare("DELETE FROM jetons_fcm WHERE jeton = ?1").bind(jeton).run();
        return erreur ? { accepte: false, erreur } : { accepte: true };
      } catch (e) {
        // Jeton d'accès Google refusé : la clé de service elle-même est en cause.
        return { accepte: false, erreur: e instanceof Error ? e.message.slice(0, 120) : "ERREUR" };
      }
    }),
  );
  return { projet: compte.project_id, appareils: jetons.length, resultats };
}

/** Annonce : au sujet pour tous (une sous-requête), aux jetons du compte quand elle est ciblée. */
export async function notifierAnnonce(env: Bindings, cible: string | null, recuperer: typeof fetch, maintenant: number): Promise<void> {
  const donnees = { type: "finday_annonce" };
  try {
    if (cible) {
      await reveillerAppareils(env, cible, donnees, recuperer, maintenant);
      return;
    }
    const compte = lireCompteService(env.FCM_COMPTE_SERVICE);
    if (compte) await envoyerFcmSujet(compte, SUJET_ANNONCES_FINDAY, donnees, recuperer, maintenant);
  } catch (erreur) {
    // L'annonce est publiée quoi qu'il arrive : Finday la lira à sa prochaine ouverture.
    console.warn("notification d'annonce non envoyée", String(erreur));
  }
}

// --- Blocs chiffrés ------------------------------------------------------------------

export async function listerBlocs(db: D1Database, utilisateurId: string, type: TypeSyncFinday | null, depuis: number): Promise<MetaBlocFinday[]> {
  const { results } = await db
    .prepare(
      `SELECT type, bloc, maj_le, taille FROM finday_blocs
       WHERE utilisateur_id = ?1 AND (?2 IS NULL OR type = ?2) AND maj_le >= ?3
       ORDER BY maj_le, type, bloc`,
    )
    .bind(utilisateurId, type, depuis)
    .all<{ type: TypeSyncFinday; bloc: string; maj_le: number; taille: number }>();
  return results.map((r) => ({ type: r.type, bloc: r.bloc, majLe: r.maj_le, taille: r.taille }));
}

export async function lireBloc(db: D1Database, utilisateurId: string, type: TypeSyncFinday, bloc: string): Promise<{ donnees: string; majLe: number } | null> {
  const l = await db
    .prepare("SELECT donnees, maj_le FROM finday_blocs WHERE utilisateur_id = ?1 AND type = ?2 AND bloc = ?3")
    .bind(utilisateurId, type, bloc)
    .first<{ donnees: string; maj_le: number }>();
  return l ? { donnees: l.donnees, majLe: l.maj_le } : null;
}

/** Dépôt ou remplacement d'un bloc, dans la limite du quota du compte (413 `quota_finday`). */
export async function deposerBloc(
  db: D1Database,
  utilisateurId: string,
  type: TypeSyncFinday,
  bloc: string,
  donnees: string,
  maintenant: number,
): Promise<{ majLe: number; change: boolean }> {
  const taille = donnees.length;
  const existant = await db
    .prepare("SELECT taille FROM finday_blocs WHERE utilisateur_id = ?1 AND type = ?2 AND bloc = ?3")
    .bind(utilisateurId, type, bloc)
    .first<{ taille: number }>();
  const total = await db
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(taille), 0) AS octets FROM finday_blocs WHERE utilisateur_id = ?1")
    .bind(utilisateurId)
    .first<{ n: number; octets: number }>();
  const blocs = (total?.n ?? 0) + (existant ? 0 : 1);
  const octets = (total?.octets ?? 0) - (existant?.taille ?? 0) + taille;
  if (blocs > QUOTA_BLOCS_FINDAY || octets > QUOTA_OCTETS_FINDAY) {
    throw new Refus(413, "quota_finday", "Espace de synchronisation Finday plein : effacez les copies du serveur depuis Finday, puis recommencez.");
  }
  // Contenu identique : aucune écriture, la date reste celle du dépôt précédent.
  const { meta } = await db
    .prepare(
      `INSERT INTO finday_blocs (utilisateur_id, type, bloc, donnees, taille, maj_le) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT (utilisateur_id, type, bloc) DO UPDATE SET donnees = excluded.donnees, taille = excluded.taille, maj_le = excluded.maj_le
       WHERE finday_blocs.donnees <> excluded.donnees`,
    )
    .bind(utilisateurId, type, bloc, donnees, taille, maintenant)
    .run();
  const l = await db
    .prepare("SELECT maj_le FROM finday_blocs WHERE utilisateur_id = ?1 AND type = ?2 AND bloc = ?3")
    .bind(utilisateurId, type, bloc)
    .first<{ maj_le: number }>();
  return { majLe: l?.maj_le ?? maintenant, change: meta.changes > 0 };
}

/** Vrai si un bloc a réellement été retiré. */
export async function supprimerBloc(db: D1Database, utilisateurId: string, type: TypeSyncFinday, bloc: string): Promise<boolean> {
  const { meta } = await db.prepare("DELETE FROM finday_blocs WHERE utilisateur_id = ?1 AND type = ?2 AND bloc = ?3").bind(utilisateurId, type, bloc).run();
  return meta.changes > 0;
}

/** Effacement total : copies et commandes en attente du compte (la synchronisation vient d'être désactivée). */
export async function effacerCopies(db: D1Database, utilisateurId: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM finday_blocs WHERE utilisateur_id = ?1").bind(utilisateurId),
    db.prepare("DELETE FROM finday_commandes WHERE utilisateur_id = ?1 AND etat = 'attente'").bind(utilisateurId),
  ]);
}

// --- Commandes -----------------------------------------------------------------------

export async function creerCommande(db: D1Database, utilisateurId: string, id: string, donnees: string, maintenant: number): Promise<void> {
  const { meta } = await db
    .prepare("INSERT INTO finday_commandes (id, utilisateur_id, donnees, etat, cree_le) VALUES (?1, ?2, ?3, 'attente', ?4) ON CONFLICT (id) DO NOTHING")
    .bind(id, utilisateurId, donnees, maintenant)
    .run();
  // Même identifiant déjà pris (rejeu, ou celui d'un autre compte) : on ne l'écrase jamais.
  if (meta.changes === 0) throw new Refus(409, "conflit", "Cette commande existe déjà.", "commande_existante");
}

export async function commandesEnAttente(db: D1Database, utilisateurId: string, maintenant: number): Promise<CommandeFinday[]> {
  const { results } = await db
    .prepare("SELECT id, donnees, cree_le FROM finday_commandes WHERE utilisateur_id = ?1 AND etat = 'attente' AND cree_le > ?2 ORDER BY cree_le LIMIT 50")
    .bind(utilisateurId, maintenant - DUREE_COMMANDE_FINDAY)
    .all<{ id: string; donnees: string; cree_le: number }>();
  return results.map((r) => ({ id: r.id, donnees: r.donnees, creeLe: r.cree_le }));
}

/** Une commande en attente de plus de 24 h est déjà « expirée », même avant le passage de la tâche planifiée. */
export async function suivreCommande(db: D1Database, utilisateurId: string, id: string, maintenant: number): Promise<SuiviCommandeFinday | null> {
  const l = await db
    .prepare("SELECT etat, cree_le, traitee_le, motif FROM finday_commandes WHERE id = ?1 AND utilisateur_id = ?2")
    .bind(id, utilisateurId)
    .first<{ etat: EtatCommandeFinday; cree_le: number; traitee_le: number | null; motif: string | null }>();
  if (!l) return null;
  const perimee = l.etat === "attente" && maintenant - l.cree_le >= DUREE_COMMANDE_FINDAY;
  const motif = l.etat === "echec" && (MOTIFS_ECHEC_FINDAY as readonly string[]).includes(l.motif ?? "") ? (l.motif as MotifEchecFinday) : null;
  return { id, etat: perimee ? "expiree" : l.etat, creeLe: l.cree_le, traiteeLe: l.traitee_le, motif };
}

/**
 * Résultat posté par le téléphone. Rejouer le même résultat est sans effet ; en changer est refusé.
 * Vrai si cet appel a clôturé la commande : c'est alors seulement que le web en est avisé.
 */
export async function enregistrerResultat(
  db: D1Database,
  utilisateurId: string,
  id: string,
  resultat: ResultatCommandeFinday,
  maintenant: number,
): Promise<boolean> {
  const suivi = await suivreCommande(db, utilisateurId, id, maintenant);
  if (!suivi) throw new Refus(404, "introuvable", "Commande inconnue.", "commande_inconnue");
  if (suivi.etat === resultat.etat) return false;
  if (suivi.etat !== "attente") throw new Refus(409, "conflit", "Cette commande est déjà clôturée.", "commande_cloturee");
  const motif = resultat.etat === "echec" ? (resultat.motif ?? null) : null;
  const { meta } = await db
    .prepare("UPDATE finday_commandes SET etat = ?1, traitee_le = ?2, motif = ?3 WHERE id = ?4 AND utilisateur_id = ?5 AND etat = 'attente'")
    .bind(resultat.etat, maintenant, motif, id, utilisateurId)
    .run();
  return meta.changes > 0;
}

/**
 * Avis temps réel aux pages Finday du compte (docs/FINDAY.md §15). Un seul
 * appel à la boîte par requête ; son échec ne fait jamais échouer la route :
 * la page relira les blocs à sa relecture de secours.
 */
export async function aviserFinday(env: Bindings, utilisateurId: string, avis: AvisFinday): Promise<void> {
  try {
    await env.BOITE.get(env.BOITE.idFromName(utilisateurId)).signalerFinday(avis);
  } catch (erreur) {
    console.warn("avis Finday non transmis", erreur instanceof Error ? erreur.name : "inconnu");
  }
}

/**
 * Avis aux appareils connectés qu'une commande attend (docs/FINDAY.md §15). Il
 * double le réveil Firebase, qui reste la voie de Finday fermée ; comme lui,
 * son échec ne fait jamais échouer la route.
 */
export async function aviserCommandeFinday(env: Bindings, utilisateurId: string): Promise<void> {
  try {
    await env.BOITE.get(env.BOITE.idFromName(utilisateurId)).signalerCommandeFinday();
  } catch (erreur) {
    console.warn("avis de commande Finday non transmis", erreur instanceof Error ? erreur.name : "inconnu");
  }
}

/** Tâche planifiée : les commandes sans réponse depuis 24 h expirent ; les anciennes sont oubliées après 30 jours. */
export async function expirerCommandes(db: D1Database, maintenant: number): Promise<void> {
  await db.batch([
    db.prepare("UPDATE finday_commandes SET etat = 'expiree', traitee_le = ?1 WHERE etat = 'attente' AND cree_le < ?2").bind(maintenant, maintenant - DUREE_COMMANDE_FINDAY),
    db.prepare("DELETE FROM finday_commandes WHERE cree_le < ?1").bind(maintenant - 30 * JOUR),
  ]);
}

// --- Administration ------------------------------------------------------------------

export async function tableauFinday(db: D1Database, maintenant: number, periode: PeriodeFinday = "30j"): Promise<TableauFinday> {
  const debut = maintenant - DUREES_PERIODE[periode];
  // Un appareil sans rapport de version (versions anciennes) n'est connu que par son jeton de réveil,
  // réinscrit à chaque démarrage : la date du jeton tient lieu de dernière activité.
  const resume = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM finday_appareils WHERE vu_le > ?1)
           + (SELECT COUNT(*) FROM jetons_fcm j WHERE j.cree_le > ?1
              AND NOT EXISTS (SELECT 1 FROM finday_appareils a WHERE a.session_id = j.session_id)) AS appareils,
         (SELECT COUNT(*) FROM finday_appareils a JOIN sessions s ON s.id = a.session_id
          WHERE a.vu_le > ?1 AND s.revoquee_le IS NULL AND s.expire_le > ?2
          AND NOT EXISTS (SELECT 1 FROM jetons_fcm j WHERE j.session_id = a.session_id)) AS sans_reveil,
         (SELECT COUNT(*) FROM (
           SELECT utilisateur_id FROM finday_appareils WHERE vu_le > ?1
           UNION SELECT utilisateur_id FROM jetons_fcm WHERE cree_le > ?1
         )) AS comptes,
         (SELECT COUNT(DISTINCT utilisateur_id) FROM finday_appareils WHERE vu_le > ?1 AND sync_web = 1) AS comptes_sync,
         (SELECT COUNT(*) FROM finday_blocs) AS blocs,
         (SELECT COALESCE(SUM(taille), 0) FROM finday_blocs) AS octets`,
    )
    .bind(debut, maintenant)
    .first<Record<string, number>>();
  const { results: versions } = await db
    .prepare(
      `SELECT version_code AS code, version_nom AS nom, COUNT(*) AS nombre FROM finday_appareils
       WHERE vu_le > ?1 GROUP BY version_code, version_nom ORDER BY version_code DESC`,
    )
    .bind(debut)
    .all<{ code: number; nom: string; nombre: number }>();
  const { results: lignesCommandes } = await db
    .prepare("SELECT etat, COUNT(*) AS n FROM finday_commandes WHERE cree_le > ?1 GROUP BY etat")
    .bind(debut)
    .all<{ etat: EtatCommandeFinday; n: number }>();
  const commandes: Record<EtatCommandeFinday, number> = { attente: 0, faite: 0, echec: 0, expiree: 0 };
  for (const c of lignesCommandes) if (c.etat in commandes) commandes[c.etat] = c.n;
  const octets = resume?.octets ?? 0;
  const { results: gros } = await db
    .prepare(
      `SELECT b.utilisateur_id AS id, COALESCE(u.nom, '') AS nom, SUM(b.taille) AS octets, COUNT(*) AS blocs
       FROM finday_blocs b LEFT JOIN utilisateurs u ON u.id = b.utilisateur_id
       GROUP BY b.utilisateur_id ORDER BY octets DESC LIMIT 5`,
    )
    .all<GrosCompteFinday>();
  // Un bloc n'est réécrit que si son contenu change : le nombre de blocs touchés en 24 h est l'estimation
  // des écritures de Finday (les commandes et rapports d'appareil s'y ajoutent, en nombre négligeable).
  // Le quota de D1 est journalier : cette mesure reste sur 24 h quelle que soit la période affichée.
  const recents = await db.prepare("SELECT COUNT(*) AS n FROM finday_blocs WHERE maj_le > ?1").bind(maintenant - JOUR).first<{ n: number }>();
  const ecritures24h = recents?.n ?? 0;
  const partStockage = octets / BUDGET_OCTETS_FINDAY;
  const { seuilStockage, seuilEcritures } = await lireSeuils(db);
  const niveauStockage = niveauQuota(partStockage * 100, seuilStockage);
  const niveauEcritures = niveauQuota(ecritures24h, seuilEcritures);
  return {
    periode,
    appareilsActifs: resume?.appareils ?? 0,
    appareilsSansReveil: resume?.sans_reveil ?? 0,
    comptes: resume?.comptes ?? 0,
    versions,
    comptesSyncWeb: resume?.comptes_sync ?? 0,
    blocs: resume?.blocs ?? 0,
    octets,
    commandes,
    quotas: {
      budgetOctets: BUDGET_OCTETS_FINDAY,
      partStockage,
      grosComptes: gros,
      ecritures24h,
      limiteEcritures: LIMITE_ECRITURES_JOUR_D1,
      seuilStockage,
      seuilEcritures,
      niveauStockage,
      niveauEcritures,
      alerteStockage: niveauStockage === "critique",
      alerteEcritures: niveauEcritures === "critique",
    },
  };
}

// --- Publications et activité récente -------------------------------------------------

/** Note une version publiée. La première date connue est gardée, sauf qu'une date de la CI remplace une date constatée. */
export async function noterPublication(db: D1Database, v: VersionPubliee, source: "ci" | "constatee", maintenant: number): Promise<void> {
  await db
    .prepare("INSERT INTO finday_publications (version_code, version_nom, publiee_le, source) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (version_code) DO UPDATE SET publiee_le = excluded.publiee_le, source = 'ci' WHERE excluded.source = 'ci' AND finday_publications.source = 'constatee'")
    .bind(v.versionCode, v.versionName, maintenant, source)
    .run();
}

/** Publications connues, la plus récente d'abord, avec le nombre d'appareils actifs (30 j) sur chacune. */
export async function historiquePublications(db: D1Database, maintenant: number, limite = 20): Promise<PublicationFinday[]> {
  const { results } = await db
    .prepare(
      `SELECT p.version_code, p.version_nom, p.publiee_le, p.source,
              (SELECT COUNT(*) FROM finday_appareils a WHERE a.version_code = p.version_code AND a.vu_le > ?1) AS appareils
       FROM finday_publications p ORDER BY p.version_code DESC LIMIT ?2`,
    )
    .bind(maintenant - APPAREIL_ACTIF, limite)
    .all<{ version_code: number; version_nom: string; publiee_le: number; source: "ci" | "constatee"; appareils: number }>();
  return results.map((l) => ({ versionCode: l.version_code, versionNom: l.version_nom, le: l.publiee_le, source: l.source, appareils: l.appareils }));
}

const LIBELLES_COMMANDE: Record<EtatCommandeFinday, { texte: string; statut: EvenementFinday["statut"] }> = {
  attente: { texte: "en attente du téléphone", statut: "attente" },
  faite: { texte: "envoyé par le téléphone", statut: "ok" },
  echec: { texte: "échec sur le téléphone", statut: "erreur" },
  expiree: { texte: "expiré sans réponse du téléphone", statut: "erreur" },
};

/**
 * Activité récente de Finday dans la période : commandes du web, synchronisations,
 * nouveaux appareils, plantages, publications, annonces et réglages. Seulement
 * des dates, des états et des décomptes : aucun contenu de SMS ni de bloc.
 */
export async function activiteFinday(db: D1Database, maintenant: number, periode: PeriodeFinday, limite = 60): Promise<EvenementFinday[]> {
  const debut = maintenant - DUREES_PERIODE[periode];
  const [commandes, syncs, appareils, plantages, publications, annonces, reglages] = await db.batch([
    db
      .prepare(
        `SELECT c.utilisateur_id, COALESCE(u.nom, '') AS nom, c.etat, c.cree_le, c.traitee_le FROM finday_commandes c
         LEFT JOIN utilisateurs u ON u.id = c.utilisateur_id WHERE c.cree_le > ?1 ORDER BY c.cree_le DESC LIMIT ?2`,
      )
      .bind(debut, limite),
    db
      .prepare(
        `SELECT b.utilisateur_id, COALESCE(u.nom, '') AS nom, MAX(b.maj_le) AS le, COUNT(*) AS blocs FROM finday_blocs b
         LEFT JOIN utilisateurs u ON u.id = b.utilisateur_id WHERE b.maj_le > ?1 GROUP BY b.utilisateur_id ORDER BY le DESC LIMIT ?2`,
      )
      .bind(debut, limite),
    db
      .prepare(
        `SELECT s.utilisateur_id, COALESCE(u.nom, '') AS nom, s.appareil, s.cree_le FROM sessions s
         JOIN utilisateurs u ON u.id = s.utilisateur_id
         WHERE s.cree_le > ?1 AND (EXISTS (SELECT 1 FROM finday_appareils a WHERE a.session_id = s.id)
                                   OR EXISTS (SELECT 1 FROM jetons_fcm j WHERE j.session_id = s.id))
         ORDER BY s.cree_le DESC LIMIT ?2`,
      )
      .bind(debut, limite),
    db.prepare("SELECT version_nom, appareil, recu_le FROM finday_plantages WHERE recu_le > ?1 ORDER BY recu_le DESC LIMIT ?2").bind(debut, limite),
    db.prepare("SELECT version_nom, publiee_le, source FROM finday_publications WHERE publiee_le > ?1 ORDER BY publiee_le DESC LIMIT ?2").bind(debut, limite),
    db.prepare("SELECT texte_fr, cible_utilisateur_id, publiee_le FROM finday_annonces WHERE publiee_le > ?1 ORDER BY publiee_le DESC LIMIT ?2").bind(debut, limite),
    db
      .prepare("SELECT admin_nom, action, detail, cree_le FROM actions_admin WHERE cible_type = 'finday' AND action = 'finday_reglages' AND cree_le > ?1 ORDER BY cree_le DESC LIMIT ?2")
      .bind(debut, limite),
  ]);
  const evenements: EvenementFinday[] = [];
  for (const c of commandes!.results as { utilisateur_id: string; nom: string; etat: EtatCommandeFinday; cree_le: number; traitee_le: number | null }[]) {
    const libelle = LIBELLES_COMMANDE[c.etat] ?? { texte: c.etat, statut: "info" as const };
    evenements.push({ type: "commande", le: c.traitee_le ?? c.cree_le, titre: `SMS demandé depuis le web : ${libelle.texte}`, detail: c.nom || null, statut: libelle.statut, compteId: c.utilisateur_id });
  }
  for (const s of syncs!.results as { utilisateur_id: string; nom: string; le: number; blocs: number }[]) {
    evenements.push({
      type: "synchronisation",
      le: s.le,
      titre: "Synchronisation vers le web",
      detail: `${s.nom || "Compte sans nom"} · ${s.blocs} ${s.blocs > 1 ? "blocs mis à jour" : "bloc mis à jour"}`,
      statut: "ok",
      compteId: s.utilisateur_id,
    });
  }
  for (const a of appareils!.results as { utilisateur_id: string; nom: string; appareil: string; cree_le: number }[]) {
    evenements.push({ type: "appareil", le: a.cree_le, titre: `Appareil connecté : ${a.appareil}`, detail: a.nom || null, statut: "info", compteId: a.utilisateur_id });
  }
  for (const p of plantages!.results as { version_nom: string; appareil: string; recu_le: number }[]) {
    evenements.push({ type: "plantage", le: p.recu_le, titre: `Plantage signalé, version ${p.version_nom}`, detail: p.appareil, statut: "erreur", compteId: null });
  }
  for (const p of publications!.results as { version_nom: string; publiee_le: number; source: "ci" | "constatee" }[]) {
    evenements.push({
      type: "publication",
      le: p.publiee_le,
      titre: `Version ${p.version_nom} publiée`,
      detail: p.source === "ci" ? "signalée par la construction" : "constatée sur GitHub, date approximative",
      statut: "ok",
      compteId: null,
    });
  }
  for (const a of annonces!.results as { texte_fr: string; cible_utilisateur_id: string | null; publiee_le: number }[]) {
    const texte = a.texte_fr.length > 90 ? `${a.texte_fr.slice(0, 89)}…` : a.texte_fr;
    evenements.push({ type: "annonce", le: a.publiee_le, titre: a.cible_utilisateur_id ? "Annonce à un compte" : "Annonce à tous", detail: texte, statut: "info", compteId: a.cible_utilisateur_id });
  }
  for (const r of reglages!.results as { admin_nom: string; detail: string | null; cree_le: number }[]) {
    evenements.push({ type: "reglages", le: r.cree_le, titre: "Réglages Finday modifiés", detail: r.admin_nom, statut: "info", compteId: null });
  }
  return evenements.sort((a, b) => b.le - a.le).slice(0, limite);
}

/**
 * Comptes qui utilisent Finday : ceux dont un appareil a envoyé son rapport,
 * et ceux qui n'ont qu'un jeton de notification Finday (versions antérieures
 * au rapport). Les plus récemment vus d'abord.
 */
export async function utilisateursFinday(db: D1Database, limite = 300): Promise<UtilisateurFinday[]> {
  const { results } = await db
    .prepare(
      `WITH f AS (
         SELECT utilisateur_id, session_id, version_code, sync_web, vu_le FROM finday_appareils
         UNION ALL
         SELECT j.utilisateur_id, j.session_id, NULL, 0, j.cree_le FROM jetons_fcm j
         WHERE NOT EXISTS (SELECT 1 FROM finday_appareils a WHERE a.session_id = j.session_id)
       )
       SELECT u.id, u.nom, u.pseudo, u.telephone,
              COUNT(DISTINCT f.session_id) AS appareils,
              MAX(f.version_code) AS version_code,
              (SELECT a.version_nom FROM finday_appareils a WHERE a.utilisateur_id = u.id ORDER BY a.version_code DESC LIMIT 1) AS version_nom,
              MAX(f.sync_web) AS sync_web,
              MAX(f.vu_le) AS vu_le
       FROM f JOIN utilisateurs u ON u.id = f.utilisateur_id
       GROUP BY u.id
       ORDER BY vu_le DESC
       LIMIT ?1`,
    )
    .bind(limite)
    .all<{ id: string; nom: string; pseudo: string | null; telephone: string | null; appareils: number; version_code: number | null; version_nom: string | null; sync_web: number; vu_le: number }>();
  return results.map((l) => ({
    id: l.id,
    nom: l.nom,
    pseudo: l.pseudo,
    telephone: l.telephone,
    appareils: l.appareils,
    versionCode: l.version_code,
    versionNom: l.version_nom,
    syncWeb: l.sync_web === 1,
    vuLe: l.vu_le,
  }));
}

/** Marques en plusieurs mots : le premier mot seul ne suffirait pas (« HMD Global Nokia 6.1 Plus »). */
const MARQUES_COMPOSEES = ["HMD Global", "Sony Ericsson"];

/** Sépare la marque du modèle dans le nom déclaré par le téléphone (fabricant puis modèle). */
export function separerAppareil(appareil: string): { marque: string; modele: string } {
  const nom = appareil.trim().replace(/\s+/g, " ");
  const composee = MARQUES_COMPOSEES.find((m) => nom.toLowerCase().startsWith(`${m.toLowerCase()} `));
  const coupure = composee ? composee.length : nom.indexOf(" ");
  if (coupure <= 0) return { marque: nom || "Inconnu", modele: "" };
  const marque = nom.slice(0, coupure);
  // Une marque tout en capitales (TECNO, REALME) est ramenée à la casse usuelle, sauf les sigles courts (ZTE, HMD).
  const lisible = marque.length > 3 && marque === marque.toUpperCase() ? marque[0] + marque.slice(1).toLowerCase() : marque;
  return { marque: lisible, modele: nom.slice(coupure + 1) };
}

/**
 * Téléphones où Finday est connectée à un compte : ceux qui ont envoyé leur rapport
 * de version et ceux qui n'ont qu'un jeton de réveil. Sessions encore valables
 * seulement : un téléphone déconnecté ou réinstallé apparaît sous sa nouvelle session.
 */
export async function appareilsFinday(db: D1Database, maintenant: number, limite = 500): Promise<AppareilFindayAdmin[]> {
  const { results } = await db
    .prepare(
      `WITH f AS (SELECT session_id FROM finday_appareils UNION SELECT session_id FROM jetons_fcm)
       SELECT s.id, s.appareil, s.cree_le, s.vu_le AS session_vu,
              u.id AS utilisateur_id, u.nom, u.pseudo,
              a.version_code, a.version_nom, a.sync_web, a.vu_le AS rapport_vu,
              EXISTS (SELECT 1 FROM jetons_fcm j WHERE j.session_id = s.id) AS notifications
       FROM f JOIN sessions s ON s.id = f.session_id
       JOIN utilisateurs u ON u.id = s.utilisateur_id
       LEFT JOIN finday_appareils a ON a.session_id = s.id
       WHERE s.revoquee_le IS NULL AND s.expire_le > ?1
       ORDER BY MAX(s.vu_le, COALESCE(a.vu_le, 0)) DESC
       LIMIT ?2`,
    )
    .bind(maintenant, limite)
    .all<{
      id: string;
      appareil: string;
      cree_le: number;
      session_vu: number;
      utilisateur_id: string;
      nom: string;
      pseudo: string | null;
      version_code: number | null;
      version_nom: string | null;
      sync_web: number | null;
      rapport_vu: number | null;
      notifications: number;
    }>();
  // Numéros des comptes concernés, en une requête : le principal d'abord.
  const comptes = [...new Set(results.map((l) => l.utilisateur_id))];
  const numeros = new Map<string, string[]>();
  for (let i = 0; i < comptes.length; i += 90) {
    const lot = comptes.slice(i, i + 90);
    const { results: lignes } = await db
      .prepare(
        `SELECT utilisateur_id, numero FROM telephones_comptes WHERE utilisateur_id IN (${lot.map((_, j) => `?${j + 1}`).join(", ")})
         ORDER BY principal DESC, verifie_le`,
      )
      .bind(...lot)
      .all<{ utilisateur_id: string; numero: string }>();
    for (const l of lignes) numeros.set(l.utilisateur_id, [...(numeros.get(l.utilisateur_id) ?? []), l.numero]);
  }
  return results.map((l) => ({
    id: l.id,
    appareil: l.appareil,
    ...separerAppareil(l.appareil),
    utilisateurId: l.utilisateur_id,
    nom: l.nom,
    pseudo: l.pseudo,
    numeros: numeros.get(l.utilisateur_id) ?? [],
    versionCode: l.version_code,
    versionNom: l.version_nom,
    notifications: l.notifications === 1,
    syncWeb: l.sync_web === 1,
    connecteLe: l.cree_le,
    vuLe: Math.max(l.session_vu, l.rapport_vu ?? 0),
  }));
}

const schemaVersionPubliee = z.object({
  versionCode: z.number().int().min(0),
  versionName: z.string().max(80),
  notes: z.string().max(5000).optional().default(""),
});

/** Dernière version publiée, lue sur GitHub : null si le fichier ne répond pas ou n'a pas la forme attendue. */
export async function derniereVersion(recuperer: typeof fetch): Promise<VersionPubliee | null> {
  try {
    const r = await recuperer(ADRESSE_VERSION_FINDAY, { redirect: "follow", signal: AbortSignal.timeout(4000), headers: { Accept: "application/json" } });
    if (!r.ok) return null;
    const lu = schemaVersionPubliee.safeParse(await r.json());
    return lu.success ? lu.data : null;
  } catch {
    return null;
  }
}

// --- Rapports de plantage (docs/FINDAY.md §11) -----------------------------------------

async function empreinteTrace(trace: string): Promise<string> {
  const octets = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(trace)));
  return Array.from(octets, (o) => o.toString(16).padStart(2, "0")).join("");
}

/**
 * Dépôt anonyme : rien du compte, de la session ni de l'adresse n'est conservé.
 * INSERT OR IGNORE : un envoi répété avec le même `id` ne crée pas de doublon.
 */
export async function deposerPlantage(db: D1Database, p: PlantageFinday, maintenant: number): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO finday_plantages (id, recu_le, version_code, version_nom, appareil, android, empreinte, trace)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
    .bind(p.id, maintenant, p.versionCode, p.versionNom, p.appareil, p.android, await empreinteTrace(p.trace), p.trace)
    .run();
}

/** Tâche planifiée : 30 jours de conservation, puis les plus anciens partent au-delà de 5 000 lignes. */
export async function nettoyerPlantages(db: D1Database, maintenant: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM finday_plantages WHERE recu_le < ?1").bind(maintenant - DUREE_PLANTAGES_FINDAY),
    db
      .prepare("DELETE FROM finday_plantages WHERE id IN (SELECT id FROM finday_plantages ORDER BY recu_le DESC, id LIMIT -1 OFFSET ?1)")
      .bind(MAX_PLANTAGES_FINDAY),
  ]);
}

/** Les plantages des 7 derniers jours, regroupés par empreinte, les plus fréquents d'abord. */
export async function plantagesAdmin(db: D1Database, maintenant: number): Promise<GroupePlantageFinday[]> {
  const { results } = await db
    .prepare(
      `SELECT p.empreinte, COUNT(*) AS nombre, MAX(p.recu_le) AS dernier,
              GROUP_CONCAT(DISTINCT p.version_code) AS versions,
              json_group_array(DISTINCT p.appareil) AS appareils,
              (SELECT t.trace FROM finday_plantages t WHERE t.empreinte = p.empreinte ORDER BY t.recu_le DESC LIMIT 1) AS trace
       FROM finday_plantages p WHERE p.recu_le > ?1
       GROUP BY p.empreinte ORDER BY nombre DESC, dernier DESC LIMIT 100`,
    )
    .bind(maintenant - 7 * JOUR)
    .all<{ empreinte: string; nombre: number; dernier: number; versions: string; appareils: string; trace: string }>();
  return results.map((r) => ({
    empreinte: r.empreinte,
    nombre: r.nombre,
    dernier: r.dernier,
    versions: r.versions.split(",").map(Number).sort((a, b) => b - a),
    appareils: (JSON.parse(r.appareils) as string[]).sort(),
    trace: r.trace,
  }));
}
