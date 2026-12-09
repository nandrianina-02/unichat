-- Historique des versions de Finday publiées, pour suivre leur adoption dans
-- l'administration. La CI le signale à chaque publication (source « ci ») ;
-- à défaut, le serveur note la version publiée la première fois qu'il la lit
-- sur GitHub (source « constatee »), la date étant alors approximative. La
-- première date connue est gardée : une version n'est jamais réécrite.
CREATE TABLE finday_publications (
  version_code INTEGER PRIMARY KEY,
  version_nom TEXT NOT NULL,
  publiee_le INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('ci', 'constatee'))
);
