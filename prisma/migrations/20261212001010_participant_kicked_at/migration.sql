-- Kick is a mark, not a deletion: the participant row (score, answers) is
-- kept for the whole session so the in-session roster never shrinks and the
-- CSV export keeps every player. kickedAt stores the LAST kick time (a re-kick
-- overwrites it); rejoining the session clears it back to NULL.
ALTER TABLE "Participant" ADD COLUMN "kickedAt" TIMESTAMP(3);
