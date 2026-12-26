BEGIN;
LOCK TABLE "Deck", "Media", "Slide", "SessionSlide", "GameSession" IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE "SlideMediaReference" (
  "slideId" TEXT NOT NULL,
  "elementId" TEXT NOT NULL,
  "mediaId" TEXT NOT NULL,
  CONSTRAINT "SlideMediaReference_pkey" PRIMARY KEY ("slideId", "elementId")
);

CREATE TABLE "SessionSlideMediaReference" (
  "sessionId" TEXT NOT NULL,
  "slideId" TEXT NOT NULL,
  "elementId" TEXT NOT NULL,
  "mediaId" TEXT NOT NULL,
  CONSTRAINT "SessionSlideMediaReference_pkey" PRIMARY KEY ("sessionId", "slideId", "elementId")
);

ALTER TABLE "SlideMediaReference"
  ADD CONSTRAINT "SlideMediaReference_slideId_fkey" FOREIGN KEY ("slideId") REFERENCES "Slide"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SlideMediaReference_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "SlideMediaReference_mediaId_idx" ON "SlideMediaReference"("mediaId");

ALTER TABLE "SessionSlideMediaReference"
  ADD CONSTRAINT "SessionSlideMediaReference_sessionId_slideId_fkey" FOREIGN KEY ("sessionId", "slideId") REFERENCES "SessionSlide"("sessionId", id) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SessionSlideMediaReference_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "SessionSlideMediaReference_mediaId_idx" ON "SessionSlideMediaReference"("mediaId");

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

  INSERT INTO "SessionSlideMediaReference" ("sessionId", "slideId", "elementId", "mediaId")
  SELECT NEW.id, r."slideId", r."elementId", r."mediaId"
  FROM "SlideMediaReference" r
  JOIN "Slide" s ON s.id = r."slideId"
  WHERE s."deckId" = NEW."deckId";
  RETURN NEW;
END;
$$;

COMMIT;
