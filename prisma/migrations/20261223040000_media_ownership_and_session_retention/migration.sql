BEGIN;
LOCK TABLE "Deck", "Media", "Slide", "SessionSlide", "GameSession" IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE "Media"
  ADD COLUMN "ownerId" TEXT,
  ADD COLUMN "storageKey" TEXT,
  ADD COLUMN "width" INTEGER,
  ADD COLUMN "height" INTEGER,
  ADD COLUMN "state" TEXT NOT NULL DEFAULT 'ready';

UPDATE "Media" m
SET "ownerId" = d."ownerId", "storageKey" = m."path"
FROM "Deck" d
WHERE d.id = m."ownerDeckId";

ALTER TABLE "Media" ALTER COLUMN "ownerDeckId" DROP NOT NULL;
ALTER TABLE "Media" DROP CONSTRAINT "Media_ownerDeckId_fkey";
ALTER TABLE "Media"
  ADD CONSTRAINT "Media_ownerDeckId_fkey" FOREIGN KEY ("ownerDeckId") REFERENCES "Deck"(id) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Media_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Media_ownerId_idx" ON "Media"("ownerId");
CREATE INDEX "Media_ownerDeckId_idx" ON "Media"("ownerDeckId");

ALTER TABLE "SessionSlide" ADD COLUMN "mediaId" TEXT;
UPDATE "SessionSlide" ss
SET "mediaId" = m.id
FROM "Media" m
WHERE m.id = ss."imageId";
ALTER TABLE "SessionSlide"
  ADD CONSTRAINT "SessionSlide_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "SessionSlide_mediaId_idx" ON "SessionSlide"("mediaId");

CREATE OR REPLACE FUNCTION capture_session_slides() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "SessionSlide" ("sessionId", id, position, type, data, "timerSeconds", "imageId", "mediaId", "speakerNotes")
  SELECT NEW.id, s.id, s.position, s.type, s.data, s."timerSeconds", s."imageId", m.id, s."speakerNotes"
  FROM "Slide" s
  LEFT JOIN "Media" m ON m.id = s."imageId"
  WHERE s."deckId" = NEW."deckId";
  IF NOT FOUND AND NEW.status <> 'ended' THEN
    RAISE EXCEPTION 'Cannot start a session without slides';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION bind_session_slide_media() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."mediaId" IS NOT NULL AND NEW."imageId" IS DISTINCT FROM NEW."mediaId" THEN
    RAISE EXCEPTION 'SessionSlide imageId and mediaId must reference the same media';
  END IF;
  IF NEW."imageId" IS NOT NULL AND NEW."mediaId" IS NULL AND EXISTS (
    SELECT 1 FROM "Media" WHERE id = NEW."imageId"
  ) THEN
    NEW."mediaId" = NEW."imageId";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER bind_session_slide_media
BEFORE INSERT OR UPDATE ON "SessionSlide"
FOR EACH ROW EXECUTE FUNCTION bind_session_slide_media();

CREATE FUNCTION protect_media_content() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.path IS DISTINCT FROM OLD.path
    OR NEW."storageKey" IS DISTINCT FROM OLD."storageKey"
    OR NEW.mime IS DISTINCT FROM OLD.mime
    OR NEW.size IS DISTINCT FROM OLD.size
    OR NEW.width IS DISTINCT FROM OLD.width
    OR NEW.height IS DISTINCT FROM OLD.height
    OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'Media content and ownership are immutable; create a replacement media id';
  END IF;
  IF OLD.state = 'ready' AND NEW.state IS DISTINCT FROM OLD.state THEN
    RAISE EXCEPTION 'Ready media state is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_media_content
BEFORE UPDATE ON "Media"
FOR EACH ROW EXECUTE FUNCTION protect_media_content();

COMMIT;
