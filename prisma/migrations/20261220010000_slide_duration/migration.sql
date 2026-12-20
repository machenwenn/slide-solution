-- Normalize editable decks before future snapshots. Keep session history intact.
UPDATE "Slide" SET "timerSeconds" = 10
WHERE "type" NOT IN ('spinner', 'leaderboard')
  AND ("timerSeconds" IS NULL OR "timerSeconds" NOT BETWEEN 5 AND 300);
