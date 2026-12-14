-- Motif d'un signalement, choisi par la personne qui signale, et des
-- détails facultatifs. Les signalements antérieurs n'en ont pas : NULL se
-- lit « non précisé » dans l'administration.
ALTER TABLE signalements ADD COLUMN motif TEXT CHECK (motif IN ('spam', 'harcelement', 'inapproprie', 'usurpation', 'autre'));
ALTER TABLE signalements ADD COLUMN details TEXT;
