-- Link every game session to the account that launched it (hostId): the only
-- account allowed on /host/[pin] and the owner of the session history on
-- /profile. Backfilled from the deck owner so existing rows stay valid.
ALTER TABLE "GameSession" ADD COLUMN "hostId" TEXT;

UPDATE "GameSession" gs SET "hostId" = d."ownerId" FROM "Deck" d WHERE gs."deckId" = d."id";

ALTER TABLE "GameSession" ALTER COLUMN "hostId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "GameSession_hostId_idx" ON "GameSession"("hostId");

-- AddForeignKey
ALTER TABLE "GameSession" ADD CONSTRAINT "GameSession_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
