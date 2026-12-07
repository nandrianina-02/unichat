-- Finday dans UniChat : espace d'administration (annonces, versions, réglages
-- à distance) et synchronisation chiffrée vers le web. Contrat : docs/FINDAY.md.

-- Journal de l'administration : le contrôle de cible_type n'acceptait que trois
-- valeurs et SQLite ne modifie pas une contrainte en place ; on recrée la table
-- pour y admettre « finday ». Aucune autre table ne la référence.
CREATE TABLE actions_admin_nouvelle (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  admin_nom TEXT NOT NULL,
  action TEXT NOT NULL,
  cible_type TEXT NOT NULL CHECK (cible_type IN ('utilisateur', 'groupe', 'signalement', 'finday')),
  cible_id TEXT NOT NULL,
  cible_nom TEXT,
  detail TEXT,
  cree_le INTEGER NOT NULL
);
INSERT INTO actions_admin_nouvelle SELECT id, admin_id, admin_nom, action, cible_type, cible_id, cible_nom, detail, cree_le FROM actions_admin;
DROP TABLE actions_admin;
ALTER TABLE actions_admin_nouvelle RENAME TO actions_admin;
CREATE INDEX actions_admin_date ON actions_admin (cree_le);

-- Appareils Finday : une ligne par session, pour le tableau de l'administration
-- (versions en circulation, comptes avec synchronisation). Elle disparaît avec
-- la session. vu_le n'est rafraîchi qu'au bout de 12 h : l'offre gratuite de D1
-- n'accorde que 100 000 écritures par jour pour tout le service.
CREATE TABLE finday_appareils (
  session_id TEXT PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  version_code INTEGER NOT NULL,
  version_nom TEXT NOT NULL,
  sync_web INTEGER NOT NULL DEFAULT 0,
  vu_le INTEGER NOT NULL
);
CREATE INDEX finday_appareils_utilisateur ON finday_appareils (utilisateur_id);

-- Annonces de l'agent Finday, à tous ou à un seul compte, avec une plage de
-- versions facultative. Une annonce retirée reste en base (retiree_le) : le
-- journal de l'administration y renvoie encore.
CREATE TABLE finday_annonces (
  id TEXT PRIMARY KEY,
  texte_fr TEXT NOT NULL,
  texte_en TEXT,
  texte_mg TEXT,
  lien TEXT,
  cible_utilisateur_id TEXT REFERENCES utilisateurs (id) ON DELETE CASCADE,
  version_min INTEGER,
  version_max INTEGER,
  auteur_id TEXT NOT NULL,
  publiee_le INTEGER NOT NULL,
  retiree_le INTEGER
);
CREATE INDEX finday_annonces_date ON finday_annonces (publiee_le);

-- Réglages à distance (version_min, messagerie_internet, sync_web) : une
-- clé, une valeur ; les valeurs par défaut sont dans le code, pas ici.
CREATE TABLE finday_reglages (
  cle TEXT PRIMARY KEY,
  valeur TEXT NOT NULL,
  maj_le INTEGER NOT NULL
);

-- Blocs chiffrés de SMS, d'appels et de contacts. Le serveur ne voit que le
-- type, un identifiant opaque, la taille et la date : donnees est un
-- AES-256-GCM en base64 dont la clé ne quitte jamais les appareils du compte.
CREATE TABLE finday_blocs (
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  bloc TEXT NOT NULL,
  donnees TEXT NOT NULL,
  taille INTEGER NOT NULL,
  maj_le INTEGER NOT NULL,
  PRIMARY KEY (utilisateur_id, type, bloc)
);
CREATE INDEX finday_blocs_maj ON finday_blocs (utilisateur_id, type, maj_le);

-- Commandes du web vers le téléphone (envoi de SMS), chiffrées de bout en
-- bout. Etat : attente, faite, echec, expiree (plus de 24 h sans réponse).
CREATE TABLE finday_commandes (
  id TEXT PRIMARY KEY,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  donnees TEXT NOT NULL,
  etat TEXT NOT NULL,
  cree_le INTEGER NOT NULL,
  traitee_le INTEGER
);
CREATE INDEX finday_commandes_utilisateur ON finday_commandes (utilisateur_id, etat);
