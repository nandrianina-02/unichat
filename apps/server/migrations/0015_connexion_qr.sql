-- Connexion du navigateur par un téléphone déjà connecté (QR code, FINDAY.md §9).
--
-- Le navigateur crée une ligne en attente ; Finday l'approuve, ce qui crée la
-- session web. Le jeton de session reste ici en clair le temps d'un sondage :
-- le navigateur le prend à la première lecture, qui l'efface. Le sondage du
-- navigateur n'est comparé que par empreinte, et ne lit que : tant que la
-- connexion est en attente, rien n'est écrit (quota d'écritures D1).
CREATE TABLE connexions_qr (
  canal TEXT PRIMARY KEY,
  sondage_hash TEXT NOT NULL,      -- SHA-256 du jeton de sondage, connu du seul navigateur
  appareil TEXT NOT NULL,          -- nomAppareil(User-Agent) du navigateur
  ville TEXT, pays TEXT,           -- lieu(c) du navigateur
  cree_le INTEGER NOT NULL,
  expire_le INTEGER NOT NULL,      -- cree_le + 2 minutes
  utilisateur_id TEXT REFERENCES utilisateurs (id) ON DELETE CASCADE,
  jeton TEXT,                      -- jeton de session en clair, effacé dès que le navigateur l'a pris
  approuvee_le INTEGER,
  retiree_le INTEGER
);
CREATE INDEX connexions_qr_creation ON connexions_qr (cree_le);
