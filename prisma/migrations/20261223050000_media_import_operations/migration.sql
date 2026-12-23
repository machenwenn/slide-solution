BEGIN;
CREATE TABLE "MediaImportOperation" (
  "ownerId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "deckId" TEXT NOT NULL,
  "payloadHash" TEXT NOT NULL,
  "assetId" TEXT,
  "storageKey" TEXT,
  "state" TEXT NOT NULL DEFAULT 'processing',
  "errorCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MediaImportOperation_pkey" PRIMARY KEY ("ownerId", "key")
);
CREATE INDEX "MediaImportOperation_assetId_idx" ON "MediaImportOperation"("assetId");
CREATE INDEX "MediaImportOperation_state_createdAt_idx" ON "MediaImportOperation"("state", "createdAt");
COMMIT;
