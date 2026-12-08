/**
 * Limitation du nombre de demandes, par fenêtre fixe, dans D1.
 *
 * Une seule écriture par appel (UPSERT … RETURNING). Réservé aux routes
 * sensibles et peu fréquentes (connexion, recherche) : le temps réel aura
 * ses propres compteurs en mémoire dans les Durable Objects.
 */
export async function autoriser(
  db: D1Database,
  cle: string,
  maximum: number,
  fenetreMs: number,
  maintenant: number,
): Promise<{ ok: boolean; reessayerDans: number }> {
  const debut = Math.floor(maintenant / fenetreMs) * fenetreMs;
  const ligne = await db
    .prepare(
      `INSERT INTO limites (cle, debut, compte) VALUES (?1, ?2, 1)
       ON CONFLICT (cle) DO UPDATE SET
         compte = CASE WHEN limites.debut = ?2 THEN limites.compte + 1 ELSE 1 END,
         debut = ?2
       RETURNING compte`,
    )
    .bind(cle, debut)
    .first<{ compte: number }>();
  const compte = ligne?.compte ?? 1;
  return { ok: compte <= maximum, reessayerDans: Math.ceil((debut + fenetreMs - maintenant) / 1000) };
}

/**
 * Compteur de quantité (et non de demandes) sur une fenêtre fixe : combien
 * d'unités il reste avant le plafond. Simple lecture, qui ne coûte aucune
 * écriture D1 ; l'écriture, une seule, vient après coup avec `consommer`.
 */
export async function restant(db: D1Database, cle: string, maximum: number, fenetreMs: number, maintenant: number): Promise<number> {
  const debut = Math.floor(maintenant / fenetreMs) * fenetreMs;
  const ligne = await db.prepare("SELECT debut, compte FROM limites WHERE cle = ?1").bind(cle).first<{ debut: number; compte: number }>();
  const utilise = ligne && ligne.debut === debut ? ligne.compte : 0;
  return Math.max(0, maximum - utilise);
}

/** Ajoute `quantite` unités au compteur de la fenêtre courante : une écriture, ou aucune si rien à ajouter. */
export async function consommer(db: D1Database, cle: string, quantite: number, fenetreMs: number, maintenant: number): Promise<void> {
  if (quantite <= 0) return;
  const debut = Math.floor(maintenant / fenetreMs) * fenetreMs;
  await db
    .prepare(
      `INSERT INTO limites (cle, debut, compte) VALUES (?1, ?2, ?3)
       ON CONFLICT (cle) DO UPDATE SET
         compte = CASE WHEN limites.debut = ?2 THEN limites.compte + ?3 ELSE ?3 END,
         debut = ?2`,
    )
    .bind(cle, debut, quantite)
    .run();
}
