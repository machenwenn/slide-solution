-- Additive structure-concurrency token on decks. Existing decks start at 0;
-- no data rewrite, no lock beyond the instantaneous ADD COLUMN with default.
ALTER TABLE "Deck" ADD COLUMN "structureVersion" INTEGER NOT NULL DEFAULT 0;
