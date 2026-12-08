-- Deux numéros par compte (téléphones à double SIM).
--
-- `utilisateurs.telephone` reste le numéro principal : les clients existants
-- le lisent encore. `telephones_comptes` liste tous les numéros vérifiés,
-- principal compris ; la clé primaire garantit qu'un numéro n'appartient qu'à
-- un seul compte. Le plafond de deux numéros est tenu par le serveur.
CREATE TABLE telephones_comptes (
  numero TEXT PRIMARY KEY,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  principal INTEGER NOT NULL CHECK (principal IN (0, 1)),
  verifie_le INTEGER NOT NULL
);
CREATE INDEX telephones_comptes_utilisateur ON telephones_comptes (utilisateur_id);

-- La date de vérification d'origine n'est pas conservée : la création du
-- compte est la meilleure approximation disponible.
INSERT INTO telephones_comptes (numero, utilisateur_id, principal, verifie_le)
SELECT telephone, id, 1, cree_le FROM utilisateurs WHERE telephone IS NOT NULL;

-- Une empreinte de découverte par numéro (et non plus par compte). La
-- découverte vérifie que le numéro appartient toujours au compte dans
-- telephones_comptes, ce qui rend une ligne périmée inoffensive.
CREATE TABLE empreintes_telephone_nouvelle (
  numero TEXT PRIMARY KEY,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  empreinte TEXT NOT NULL,
  prefixe TEXT NOT NULL
);
INSERT INTO empreintes_telephone_nouvelle (numero, utilisateur_id, empreinte, prefixe)
-- Seules les empreintes du numéro actuel du compte : une ligne périmée (numéro passé
-- à un autre compte) pourrait répéter un numéro et faire échouer la clé primaire.
-- La tâche planifiée recrée ce qui manquerait.
SELECT e.numero, e.utilisateur_id, e.empreinte, e.prefixe
FROM empreintes_telephone e JOIN utilisateurs u ON u.id = e.utilisateur_id AND u.telephone = e.numero;
DROP TABLE empreintes_telephone;
ALTER TABLE empreintes_telephone_nouvelle RENAME TO empreintes_telephone;
CREATE INDEX empreintes_telephone_prefixe ON empreintes_telephone (prefixe);
CREATE INDEX empreintes_telephone_utilisateur ON empreintes_telephone (utilisateur_id);

-- La vérification en cours (une par compte) dit si le numéro est secondaire.
ALTER TABLE verifications_telephone ADD COLUMN secondaire INTEGER NOT NULL DEFAULT 0;
