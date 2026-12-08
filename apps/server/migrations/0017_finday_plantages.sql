-- Rapports de plantage de Finday (docs/FINDAY.md, section 11). Anonymes : aucune
-- colonne ne relie un rapport à un compte, une session ou une adresse IP.
--
-- `id` est un UUID tiré par le téléphone : un envoi répété (réseau coupé après
-- l'écriture) ne crée pas de doublon. `empreinte` est le SHA-256 de la trace :
-- elle regroupe les mêmes plantages sans comparer des textes de 16 Kio.
CREATE TABLE finday_plantages (
  id TEXT PRIMARY KEY,
  recu_le INTEGER NOT NULL,
  version_code INTEGER NOT NULL,
  version_nom TEXT NOT NULL,
  appareil TEXT NOT NULL,
  android INTEGER NOT NULL,
  empreinte TEXT NOT NULL,
  trace TEXT NOT NULL
);
CREATE INDEX finday_plantages_recu ON finday_plantages (recu_le);
CREATE INDEX finday_plantages_empreinte ON finday_plantages (empreinte, recu_le);
