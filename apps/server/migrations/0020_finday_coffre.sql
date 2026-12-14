-- Coffre de restauration de la sauvegarde en ligne de Finday (docs/FINDAY.md §14).
--
-- La sauvegarde des discussions, déposée sur le Drive de la personne, est
-- chiffrée par une clé aléatoire de 32 octets tirée sur le téléphone. Le
-- serveur garde cette clé, chiffrée par son propre secret
-- (COFFRE_RESTAURATION_CLE), et ne la rend qu'à qui donne le bon code à
-- 6 chiffres, dix essais au plus. Il ne voit jamais la sauvegarde elle-même.
--
-- cle_chiffree : nonce (12 octets) puis AES-256-GCM de la clé, données
--   associées liées au compte ; NULL une fois détruite.
-- sel, verificateur : HMAC-SHA256 du code (clé tirée du secret), jamais le
--   code lui-même ; NULL une fois détruit.
-- Ligne gardée après destruction (essais_restants = 0) : le téléphone doit
-- pouvoir dire « 10 essais dépassés » plutôt que « aucune sauvegarde ».
CREATE TABLE finday_coffres (
  utilisateur_id TEXT PRIMARY KEY REFERENCES utilisateurs (id) ON DELETE CASCADE,
  cle_chiffree TEXT,
  sel TEXT,
  verificateur TEXT,
  essais_restants INTEGER NOT NULL,
  cree_le INTEGER NOT NULL,
  maj_le INTEGER NOT NULL
);
