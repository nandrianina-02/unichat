-- Finday : découverte des contacts par fragment d'empreinte, et notifications
-- Firebase de l'application Finday.
--
-- Empreinte SHA-256 (hexadécimal) du numéro vérifié, et ses 6 premiers
-- caractères. Finday n'envoie que ces fragments pour les numéros de son
-- répertoire, puis compare les empreintes complètes sur le téléphone : le
-- serveur ne voit jamais le répertoire. Ligne périmée si le numéro du compte
-- a changé (la requête vérifie u.telephone = numero) ; la tâche planifiée
-- la remet à jour.
CREATE TABLE empreintes_telephone (
  utilisateur_id TEXT PRIMARY KEY REFERENCES utilisateurs (id) ON DELETE CASCADE,
  numero TEXT NOT NULL,
  empreinte TEXT NOT NULL,
  prefixe TEXT NOT NULL
);
CREATE INDEX empreintes_telephone_prefixe ON empreintes_telephone (prefixe);

-- Jetons Firebase Cloud Messaging : un par appareil Finday connecté (session).
-- Le message envoyé ne contient aucun texte : il réveille Finday, qui va
-- chercher et déchiffrer elle-même le message.
CREATE TABLE jetons_fcm (
  jeton TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  cree_le INTEGER NOT NULL
);
CREATE INDEX jetons_fcm_utilisateur ON jetons_fcm (utilisateur_id);
CREATE INDEX jetons_fcm_session ON jetons_fcm (session_id);
