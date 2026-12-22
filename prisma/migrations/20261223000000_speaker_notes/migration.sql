-- Additive speaker-notes migration: private host notes on deck slides and
-- their frozen session copies. Existing rows keep NULL (no note).
BEGIN;
ALTER TABLE "Slide" ADD COLUMN "speakerNotes" TEXT;
ALTER TABLE "SessionSlide" ADD COLUMN "speakerNotes" TEXT;

-- The session-creation trigger must copy the note into the frozen snapshot so
-- later deck edits or deletes never alter an open session's notes. Replace
-- the function in place; the trigger binding is unchanged.
CREATE OR REPLACE FUNCTION capture_session_slides() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "SessionSlide" ("sessionId", id, position, type, data, "timerSeconds", "imageId", "speakerNotes")
  SELECT NEW.id, id, position, type, data, "timerSeconds", "imageId", "speakerNotes" FROM "Slide" WHERE "deckId" = NEW."deckId";
  IF NOT FOUND AND NEW.status <> 'ended' THEN
    RAISE EXCEPTION 'Cannot start a session without slides';
  END IF;
  RETURN NEW;
END;
$$;
COMMIT;
