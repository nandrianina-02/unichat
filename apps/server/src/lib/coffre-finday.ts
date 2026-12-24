import { ESSAIS_COFFRE_FINDAY, type EtatCoffreFinday } from "@unichat/shared";
import { base64url } from "./crypto";
import { Refus } from "./erreurs";

/*
 * Coffre de restauration de Finday (docs/FINDAY.md §14) : le serveur garde la
 * clé de la sauvegarde en ligne et ne la rend qu'au bon code à 6 chiffres.
 *
 * Pourquoi un HMAC du code, et non PBKDF2 : un code à 6 chiffres n'a qu'un
 * million de valeurs. Quel que soit le nombre d'itérations, qui détient la
 * base et le secret les essaie toutes en quelques minutes ; l'étirement ne
 * protège donc rien ici, et coûterait les 10 ms de calcul que l'offre
 * gratuite des Workers accorde à une requête. Toute la protection vient de
 * deux choses : le secret du serveur, hors de la base (une copie de D1 seule
 * ne livre ni clé ni moyen de tester un code), et le compteur d'essais.
 */

const encodeur = new TextEncoder();

interface ClesServeur {
  chiffrement: CryptoKey;
  verification: CryptoKey;
}

function depuisBase64(texte: string): Uint8Array | null {
  try {
    const normal = texte.trim().replace(/-/g, "+").replace(/_/g, "/");
    const binaire = atob(normal + "=".repeat((4 - (normal.length % 4)) % 4));
    return Uint8Array.from(binaire, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * Les deux clés tirées du secret COFFRE_RESTAURATION_CLE (32 octets en
 * base64) par HKDF, une par usage. Sans secret valable, le coffre est fermé :
 * 503, plutôt que d'accepter une clé que le serveur ne saurait pas protéger.
 */
export async function clesServeur(secret: string | undefined): Promise<ClesServeur> {
  const brut = secret ? depuisBase64(secret) : null;
  if (!brut || brut.length !== 32) {
    if (secret) console.error("coffre Finday : COFFRE_RESTAURATION_CLE ne fait pas 32 octets en base64");
    throw new Refus(503, "coffre_indisponible", "La protection des sauvegardes n'est pas encore en service sur le serveur. Réessayez plus tard.");
  }
  const base = await crypto.subtle.importKey("raw", brut, "HKDF", false, ["deriveKey"]);
  const hkdf = (info: string) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: encodeur.encode(info) });
  const [chiffrement, verification] = await Promise.all([
    crypto.subtle.deriveKey(hkdf("Finday-coffre-chiffrement-v1"), base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
    crypto.subtle.deriveKey(hkdf("Finday-coffre-verificateur-v1"), base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign", "verify"]),
  ]);
  return { chiffrement, verification };
}

/** Données associées : une clé chiffrée recopiée sur la ligne d'un autre compte ne se déchiffre pas. */
const associe = (utilisateurId: string) => encodeur.encode(`Finday-coffre:${utilisateurId}`);

/** Ce que signe le vérificateur : le sel, le compte et le code. */
function aSigner(sel: Uint8Array, utilisateurId: string, code: string): Uint8Array {
  const texte = encodeur.encode(`Finday-coffre-code:${utilisateurId}:${code}`);
  const tout = new Uint8Array(sel.length + texte.length);
  tout.set(sel);
  tout.set(texte, sel.length);
  return tout;
}

interface LigneCoffre {
  cle_chiffree: string | null;
  sel: string | null;
  verificateur: string | null;
  essais_restants: number;
}

async function lire(db: D1Database, utilisateurId: string): Promise<LigneCoffre | null> {
  return db
    .prepare("SELECT cle_chiffree, sel, verificateur, essais_restants FROM finday_coffres WHERE utilisateur_id = ?1")
    .bind(utilisateurId)
    .first<LigneCoffre>();
}

const detruit = (l: LigneCoffre) => l.cle_chiffree === null || l.essais_restants <= 0;

export async function etatCoffre(db: D1Database, utilisateurId: string): Promise<EtatCoffreFinday> {
  const l = await lire(db, utilisateurId);
  if (!l) return { existe: false, detruit: false, essaisRestants: 0 };
  if (detruit(l)) return { existe: true, detruit: true, essaisRestants: 0 };
  return { existe: true, detruit: false, essaisRestants: l.essais_restants };
}

/**
 * Range [cle] (32 octets, base64 « URL ») protégée par [code], en remplaçant
 * ce qui existait (y compris un coffre détruit) : c'est aussi le changement de
 * code, le téléphone renvoyant la même clé. Les essais repartent à 10.
 */
export async function deposerCoffre(db: D1Database, cles: ClesServeur, utilisateurId: string, cle: string, code: string, maintenant: number): Promise<EtatCoffreFinday> {
  const octets = depuisBase64(cle);
  if (!octets || octets.length !== 32) throw new Refus(400, "requete_invalide", "Clé de restauration invalide.", "cle_coffre_invalide");
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const chiffre = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: associe(utilisateurId) }, cles.chiffrement, octets));
  const scelle = new Uint8Array(nonce.length + chiffre.length);
  scelle.set(nonce);
  scelle.set(chiffre, nonce.length);
  const sel = crypto.getRandomValues(new Uint8Array(16));
  const verificateur = new Uint8Array(await crypto.subtle.sign("HMAC", cles.verification, aSigner(sel, utilisateurId, code)));
  await db
    .prepare(
      `INSERT INTO finday_coffres (utilisateur_id, cle_chiffree, sel, verificateur, essais_restants, cree_le, maj_le)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
       ON CONFLICT (utilisateur_id) DO UPDATE SET
         cle_chiffree = excluded.cle_chiffree, sel = excluded.sel, verificateur = excluded.verificateur,
         essais_restants = excluded.essais_restants, maj_le = excluded.maj_le`,
    )
    .bind(utilisateurId, base64url(scelle), base64url(sel), base64url(verificateur), ESSAIS_COFFRE_FINDAY, maintenant)
    .run();
  return { existe: true, detruit: false, essaisRestants: ESSAIS_COFFRE_FINDAY };
}

export type OuvertureCoffre = { ok: true; cle: string } | { ok: false; essaisRestants: number };

/**
 * Bon code : rend la clé et remet les essais à 10. Mauvais code : un essai de
 * moins, en une seule écriture qui efface aussi la clé au dernier essai — il
 * n'existe aucun instant où le compteur serait à 0 avec la clé encore là.
 */
export async function ouvrirCoffre(db: D1Database, cles: ClesServeur, utilisateurId: string, code: string, maintenant: number): Promise<OuvertureCoffre> {
  const l = await lire(db, utilisateurId);
  if (!l) throw new Refus(404, "introuvable", "Aucune clé de restauration n'est enregistrée pour ce compte.", "coffre_absent");
  if (detruit(l) || !l.sel || !l.verificateur) throw coffreDetruit();
  const sel = depuisBase64(l.sel);
  const attendu = depuisBase64(l.verificateur);
  if (!sel || !attendu) throw new Refus(500, "coffre_illisible", "La clé de restauration ne peut plus être lue.");

  // crypto.subtle.verify compare en temps constant : la durée de la réponse ne dit rien du code.
  const bon = await crypto.subtle.verify("HMAC", cles.verification, attendu, aSigner(sel, utilisateurId, code));
  if (!bon) {
    const reste = await db
      .prepare(
        `UPDATE finday_coffres SET
           essais_restants = essais_restants - 1,
           cle_chiffree = CASE WHEN essais_restants <= 1 THEN NULL ELSE cle_chiffree END,
           sel = CASE WHEN essais_restants <= 1 THEN NULL ELSE sel END,
           verificateur = CASE WHEN essais_restants <= 1 THEN NULL ELSE verificateur END,
           maj_le = ?2
         WHERE utilisateur_id = ?1 AND essais_restants > 0
         RETURNING essais_restants`,
      )
      .bind(utilisateurId, maintenant)
      .first<{ essais_restants: number }>();
    // Aucune ligne rendue : un autre essai simultané a épuisé le compteur entre la lecture et l'écriture.
    if (!reste) throw coffreDetruit();
    return { ok: false, essaisRestants: Math.max(0, reste.essais_restants) };
  }

  const scelle = l.cle_chiffree ? depuisBase64(l.cle_chiffree) : null;
  if (!scelle || scelle.length < 13) throw new Refus(500, "coffre_illisible", "La clé de restauration ne peut plus être lue.");
  let cle: Uint8Array;
  try {
    cle = new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: scelle.slice(0, 12), additionalData: associe(utilisateurId) }, cles.chiffrement, scelle.slice(12)),
    );
  } catch {
    // Secret du serveur changé depuis le dépôt : le code était bon, mais la clé n'est plus lisible.
    throw new Refus(500, "coffre_illisible", "La clé de restauration ne peut plus être lue par le serveur.");
  }
  // Pas d'écriture si rien ne change : l'offre gratuite de D1 compte chaque écriture.
  if (l.essais_restants < ESSAIS_COFFRE_FINDAY) {
    await db
      .prepare("UPDATE finday_coffres SET essais_restants = ?2, maj_le = ?3 WHERE utilisateur_id = ?1 AND cle_chiffree IS NOT NULL")
      .bind(utilisateurId, ESSAIS_COFFRE_FINDAY, maintenant)
      .run();
  }
  return { ok: true, cle: base64url(cle) };
}

export async function supprimerCoffre(db: D1Database, utilisateurId: string): Promise<void> {
  await db.prepare("DELETE FROM finday_coffres WHERE utilisateur_id = ?1").bind(utilisateurId).run();
}

function coffreDetruit(): Refus {
  return new Refus(410, "coffre_detruit", `${ESSAIS_COFFRE_FINDAY} essais dépassés : cette sauvegarde ne peut plus être ouverte avec un code.`);
}
