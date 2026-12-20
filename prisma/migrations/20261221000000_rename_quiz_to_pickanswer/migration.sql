-- Rename the "quiz" slide type to "pickanswer" in stored rows (Slide.data is
-- JSONB and carries its own "type" field, so both the column and the payload
-- are updated).
UPDATE "Slide" SET "type" = 'pickanswer', "data" = jsonb_set("data", '{type}', '"pickanswer"') WHERE "type" = 'quiz';
UPDATE "SessionSlide" SET "type" = 'pickanswer', "data" = jsonb_set("data", '{type}', '"pickanswer"') WHERE "type" = 'quiz';
