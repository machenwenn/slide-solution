BEGIN;

ALTER TABLE "GameSession"
  ADD COLUMN "startSlideId" TEXT,
  ADD COLUMN "navigationRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "navigationMode" TEXT NOT NULL DEFAULT 'live',
  ADD COLUMN "slideProgress" JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE "SessionCommand" (
  "sessionId" TEXT NOT NULL,
  "commandId" TEXT NOT NULL,
  "payloadHash" TEXT NOT NULL,
  "navigationRevision" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SessionCommand_pkey" PRIMARY KEY ("sessionId", "commandId"),
  CONSTRAINT "SessionCommand_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "GameSession"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "SessionCommand_sessionId_createdAt_idx"
  ON "SessionCommand"("sessionId", "createdAt");

COMMIT;
