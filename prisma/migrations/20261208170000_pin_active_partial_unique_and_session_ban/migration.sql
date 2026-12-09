-- PINs are join codes scoped to OPEN sessions only: a new session may reuse
-- the PIN of an ended one, so the global unique constraint is replaced by a
-- partial unique index (Prisma cannot express partial indexes in the schema,
-- hence the hand-written SQL; the schema has no @unique on GameSession.pin).
DROP INDEX IF EXISTS "GameSession_pin_key";

CREATE UNIQUE INDEX "GameSession_pin_active_unique" ON "GameSession"("pin") WHERE "status" <> 'ended';

-- CreateTable
CREATE TABLE "SessionBan" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionBan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SessionBan_sessionId_displayName_key" ON "SessionBan"("sessionId", "displayName");

-- AddForeignKey
ALTER TABLE "SessionBan" ADD CONSTRAINT "SessionBan_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "GameSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
