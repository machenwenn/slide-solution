-- Additive idempotency registry for structural operations (spec commit 5).
-- No existing table is altered; rollback = drop this table only, all
-- presentation data is preserved.
CREATE TABLE "StructuralOperation" (
    "key" TEXT NOT NULL,
    "deckId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "resultJson" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StructuralOperation_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "StructuralOperation_deckId_idx" ON "StructuralOperation"("deckId");
CREATE INDEX "StructuralOperation_createdAt_idx" ON "StructuralOperation"("createdAt");
