import { LONGUEUR_PREFIXE, type Decouvert } from "@unichat/shared";
import { SELECTION_CARTE, versCarte, type LigneCarte } from "./profils";

/** Empreinte SHA-256 en hexadÃ©cimal d'un numÃ©ro dÃ©jÃ  normalisÃ© (Â« +261341234567 Â»). */
export async function empreinteTelephone(numero: string): Promise<string> {
  const octets = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(numero)));
  return Array.from(octets, (o) => o.toString(16).padStart(2, "0")).join("");
}

/**
 * Range l'empreinte d'un numéro de compte. La clé est le numéro : s'il a
 * changé de titulaire, la ligne passe au nouveau.
 */
export async function enregistrerEmpreinte(db: D1Database, utilisateurId: string, numero: string): Promise<void> {
  const empreinte = await empreinteTelephone(numero);
  await db
    .prepare(
      `INSERT INTO empreintes_telephone (numero, utilisateur_id, empreinte, prefixe) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (numero) DO UPDATE SET utilisateur_id = excluded.utilisateur_id, empreinte = excluded.empreinte, prefixe = excluded.prefixe`,
    )
    .bind(numero, utilisateurId, empreinte, empreinte.slice(0, LONGUEUR_PREFIXE))
    .run();
}

/**
 * Rattrapage par la tâche planifiée : numéros (principaux et secondaires)
 * sans empreinte, puis empreintes dont le numéro n'appartient plus au compte.
 * Par petits lots, pour rester dans le temps de calcul de l'offre gratuite.
 */
export async function synchroniserEmpreintes(db: D1Database, lot = 200): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT t.utilisateur_id, t.numero FROM telephones_comptes t
       LEFT JOIN empreintes_telephone e ON e.numero = t.numero AND e.utilisateur_id = t.utilisateur_id
       WHERE e.numero IS NULL LIMIT ?1`,
    )
    .bind(lot)
    .all<{ utilisateur_id: string; numero: string }>();
  for (const r of results) await enregistrerEmpreinte(db, r.utilisateur_id, r.numero);
  await db
    .prepare(
      `DELETE FROM empreintes_telephone WHERE numero IN (
         SELECT e.numero FROM empreintes_telephone e
         LEFT JOIN telephones_comptes t ON t.numero = e.numero AND t.utilisateur_id = e.utilisateur_id
         WHERE t.numero IS NULL LIMIT ?1)`,
    )
    .bind(lot)
    .run();
  return results.length;
}

/**
 * Comptes trouvables par numÃ©ro dont l'empreinte commence par l'un des
 * fragments reÃ§us. Ni soi, ni les comptes suspendus, ni ceux qu'on a bloquÃ©s
 * ou qui nous ont bloquÃ©s.
 */
export async function decouvrir(db: D1Database, prefixes: string[], lecteurId: string): Promise<Decouvert[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SELECTION_CARTE}, e.empreinte AS empreinte
       FROM empreintes_telephone e
       JOIN telephones_comptes t ON t.numero = e.numero AND t.utilisateur_id = e.utilisateur_id
       JOIN utilisateurs u ON u.id = e.utilisateur_id
       WHERE e.prefixe IN (SELECT value FROM json_each(?2))
         AND u.trouvable_telephone = 1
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
