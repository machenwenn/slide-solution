-- Reconnect-token audit trail: every successful player:rejoin increments
-- rejoinCount and stamps lastRejoinAt (rotation issues a NEW token and the
-- old one is revoked by no longer matching).
ALTER TABLE "Participant" ADD COLUMN "rejoinCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Participant" ADD COLUMN "lastRejoinAt" TIMESTAMP(3);
