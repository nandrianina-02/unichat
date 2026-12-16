-- Raison d'un échec de commande rapportée par Finday (docs/FINDAY.md §15) :
-- rôle par défaut manquant, autorisation refusée, cible introuvable, etc.
ALTER TABLE finday_commandes ADD COLUMN motif TEXT;
