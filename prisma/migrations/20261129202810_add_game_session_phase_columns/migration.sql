-- AlterTable
ALTER TABLE "GameSession" ADD COLUMN     "currentSlideIndex" INTEGER,
ADD COLUMN     "phase" TEXT NOT NULL DEFAULT 'lobby';
