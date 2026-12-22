-- Optimistic-concurrency versions on Deck and Slide. Every content mutation
-- (rename, updateSlide, updateSpeakerNote) increments the version atomically
-- under a where-condition on the expected version; a mismatch is a conflict,
-- never a silent last-write-win.
BEGIN;
ALTER TABLE "Deck" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Slide" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
COMMIT;
