ALTER TABLE "GameSession" ADD COLUMN "slideShownAt" TIMESTAMP(3);

CREATE TABLE "ScoreAttribution" (
  "sessionId" TEXT NOT NULL,
  "slideId" TEXT NOT NULL,
  "participantId" TEXT NOT NULL,
  "points" INTEGER NOT NULL,
  "total" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ScoreAttribution_pkey" PRIMARY KEY ("sessionId", "slideId", "participantId"),
  CONSTRAINT "ScoreAttribution_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "GameSession"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ScoreAttribution_sessionId_slideId_fkey" FOREIGN KEY ("sessionId", "slideId") REFERENCES "SessionSlide"("sessionId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ScoreAttribution_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ScoreAttribution_participantId_idx" ON "ScoreAttribution"("participantId");

INSERT INTO "ScoreAttribution" ("sessionId", "slideId", "participantId", "points", "total")
SELECT a."sessionId", a."slideId", a."participantId", a."points", p."score"
FROM "Answer" a
JOIN "Participant" p ON p."id" = a."participantId"
JOIN "GameSession" s ON s."id" = a."sessionId"
WHERE s."status" = 'ended'
ON CONFLICT DO NOTHING;
