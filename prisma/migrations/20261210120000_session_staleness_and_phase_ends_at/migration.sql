-- Staleness reaper support + persisted phase timer.
-- createdAt/updatedAt let the janitor age out sessions that were never ended
-- (host closed the tab, crash, deploy); phaseEndsAt lets a restart re-arm the
-- slide timer instead of leaving a timed slide stuck in "show".
ALTER TABLE "GameSession"
  ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "phaseEndsAt" TIMESTAMP(3);
