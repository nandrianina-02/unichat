import { LONGUEUR_PREFIXE, type Decouvert } from "@unichat/shared";
import { SELECTION_CARTE, versCarte, type LigneCarte } from "./profils";

/** Empreinte SHA-256 en hexadécimal d'un numéro déjà normalisé (« +261341234567 »). */
export async function empreinteTelephone(numero: string): Promise<string> {
  const octets = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(numero)));
  return Array.from(octets, (o) => o.toString(16).padStart(2, "0")).join("");
}

/** Range l'empreinte du numéro d'un compte (ou l'efface s'il n'en a plus). */
export async function enregistrerEmpreinte(db: D1Database, utilisateurId: string, numero: string | null): Promise<void> {
  if (!numero) {
    await db.prepare("DELETE FROM empreintes_telephone WHERE utilisateur_id = ?1").bind(utilisateurId).run();
    return;
  }
  const empreinte = await empreinteTelephone(numero);
  await db
    .prepare(
      `INSERT INTO empreintes_telephone (utilisateur_id, numero, empreinte, prefixe) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (utilisateur_id) DO UPDATE SET numero = excluded.numero, empreinte = excluded.empreinte, prefixe = excluded.prefixe`,
    )
    .bind(utilisateurId, numero, empreinte, empreinte.slice(0, LONGUEUR_PREFIXE))
    .run();
}

/**
 * Rattrapage par la tâche planifiée : comptes dont le numéro n'a pas encore
 * d'empreinte, ou une empreinte périmée. Par petits lots, pour rester dans le
 * temps de calcul de l'offre gratuite.
 */
export async function synchroniserEmpreintes(db: D1Database, lot = 200): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT u.id, u.telephone FROM utilisateurs u LEFT JOIN empreintes_telephone e ON e.utilisateur_id = u.id
       WHERE u.telephone IS NOT NULL AND (e.numero IS NULL OR e.numero <> u.telephone) LIMIT ?1`,
    )
    .bind(lot)
    .all<{ id: string; telephone: string }>();
  for (const r of results) await enregistrerEmpreinte(db, r.id, r.telephone);
  await db
    .prepare(
      `DELETE FROM empreintes_telephone WHERE utilisateur_id IN (
         SELECT e.utilisateur_id FROM empreintes_telephone e JOIN utilisateurs u ON u.id = e.utilisateur_id
         WHERE u.telephone IS NULL LIMIT ?1)`,
    )
    .bind(lot)
    .run();
  return results.length;
}

/**
 * Comptes trouvables par numéro dont l'empreinte commence par l'un des
 * fragments reçus. Ni soi, ni les comptes suspendus, ni ceux qu'on a bloqués
 * ou qui nous ont bloqués.
 */
export async function decouvrir(db: D1Database, prefixes: string[], lecteurId: string): Promise<Decouvert[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SELECTION_CARTE}, e.empreinte AS empreinte
       FROM empreintes_telephone e JOIN utilisateurs u ON u.id = e.utilisateur_id
       WHERE e.prefixe IN (SELECT value FROM json_each(?2))
         AND u.telephone = e.numero AND u.trouvable_telephone = 1
         AND u.suspendu_le IS NULL AND u.pseudo IS NOT NULL AND u.id <> ?1
         AND NOT EXISTS (SELECT 1 FROM blocages b WHERE b.bloqueur_id = u.id AND b.bloque_id = ?1)
       LIMIT 500`,
    )
    .bind(lecteurId, JSON.stringify(prefixes))
    .all<LigneCarte & { empreinte: string }>();
  return results
    .map((l) => ({ empreinte: l.empreinte, carte: versCarte(l, lecteurId) }))
    .filter((d) => !d.carte.bloque);
}
