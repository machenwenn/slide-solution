-- Expand, backfill and switch constraints atomically. Legacy clients may
-- still create sessions and answers until the web process restarts.
BEGIN;
LOCK TABLE "Deck", "Slide", "GameSession", "Participant", "Answer" IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE "GameSession" ADD COLUMN "deckTitle" TEXT NOT NULL DEFAULT '',
  ALTER COLUMN "deckId" DROP NOT NULL,
  DROP CONSTRAINT "GameSession_deckId_fkey",
  ADD CONSTRAINT "GameSession_deckId_fkey" FOREIGN KEY ("deckId") REFERENCES "Deck"(id) ON DELETE SET NULL ON UPDATE CASCADE;
CREATE TABLE "SessionSlide" (
  "sessionId" TEXT NOT NULL REFERENCES "GameSession"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  id TEXT NOT NULL, position INTEGER NOT NULL, type TEXT NOT NULL, data JSONB NOT NULL,
  "timerSeconds" INTEGER, "imageId" TEXT,
  PRIMARY KEY ("sessionId", id), UNIQUE ("sessionId", position)
);
-- Old sessions can only be reconstructed from their current decks.
UPDATE "GameSession" g SET "deckTitle" = d.title FROM "Deck" d WHERE d.id = g."deckId";
INSERT INTO "SessionSlide"
SELECT g.id, s.id, s.position, s.type, s.data, s."timerSeconds", s."imageId"
FROM "GameSession" g JOIN "Slide" s ON s."deckId" = g."deckId";
ALTER TABLE "Answer" ADD COLUMN "sessionId" TEXT NOT NULL DEFAULT '';
UPDATE "Answer" a SET "sessionId" = p."sessionId" FROM "Participant" p WHERE p.id = a."participantId";
ALTER TABLE "Answer" ADD CONSTRAINT "Answer_sessionId_slideId_fkey"
  FOREIGN KEY ("sessionId", "slideId") REFERENCES "SessionSlide"("sessionId", id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Answer" DROP CONSTRAINT "Answer_slideId_fkey";

CREATE FUNCTION capture_deck_title() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT title INTO STRICT NEW."deckTitle" FROM "Deck" WHERE id = NEW."deckId" FOR SHARE;
  RETURN NEW;
END;
$$;
CREATE TRIGGER capture_deck_title BEFORE INSERT ON "GameSession"
FOR EACH ROW EXECUTE FUNCTION capture_deck_title();

CREATE FUNCTION capture_session_slides() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "SessionSlide" ("sessionId", id, position, type, data, "timerSeconds", "imageId")
  SELECT NEW.id, id, position, type, data, "timerSeconds", "imageId" FROM "Slide" WHERE "deckId" = NEW."deckId";
  IF NOT FOUND AND NEW.status <> 'ended' THEN
    RAISE EXCEPTION 'Cannot start a session without slides';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER capture_session_slides AFTER INSERT ON "GameSession"
FOR EACH ROW EXECUTE FUNCTION capture_session_slides();

CREATE FUNCTION bind_answer_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT "sessionId" INTO STRICT NEW."sessionId" FROM "Participant" WHERE id = NEW."participantId";
  RETURN NEW;
END;
$$;
CREATE TRIGGER bind_answer_session BEFORE INSERT OR UPDATE OF "participantId", "sessionId" ON "Answer"
FOR EACH ROW EXECUTE FUNCTION bind_answer_session();
COMMIT;
