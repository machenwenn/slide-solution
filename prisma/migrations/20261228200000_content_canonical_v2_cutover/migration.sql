-- One-time cutover: convert all pre-V2 Content slides to the canonical
-- GraphicContentV2 format. Classic slides (no graphic) are rebuilt as a
-- title + body text composition. Graphic V1 slides are converted in place
-- (element ids preserved, rotation added, paint/reading orders computed).
-- Classic slides carrying a legacy Slide.imageId and unparseable or
-- future-schema documents are unrecoverable development data and are
-- removed. Slide positions are re-numbered per deck after removals.
-- Frozen SessionSlide copies are converted with the same rules; their
-- SessionSlideMediaReference rows are rebuilt from the converted graphic.
-- Other slide types, accounts, media rows and V2 documents are untouched.

BEGIN;
LOCK TABLE "Slide", "SessionSlide", "SlideMediaReference", "SessionSlideMediaReference", "Deck" IN SHARE ROW EXCLUSIVE MODE;

-- Split text into V2 paragraphs: one paragraph per line, empty lines produce
-- an empty segments array (mirrors paragraphsFromText in the shared package).
CREATE OR REPLACE FUNCTION pg_temp.text_to_paragraphs(txt TEXT) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('segments',
      CASE WHEN line = '' THEN '[]'::jsonb
      ELSE jsonb_build_array(jsonb_build_object('text', line, 'bold', false, 'italic', false))
      END
    ) ORDER BY ord
  ), '[]'::jsonb)
  FROM unnest(string_to_array(COALESCE(txt, ''), E'\n')) WITH ORDINALITY AS t(line, ord);
$$ LANGUAGE sql IMMUTABLE;

-- Flatten V2 paragraphs back to plain text (mirrors graphicElementText).
CREATE OR REPLACE FUNCTION pg_temp.paragraphs_to_text(paras JSONB) RETURNS TEXT AS $$
  SELECT COALESCE(string_agg(line_text, E'\n' ORDER BY ord), '')
  FROM (
    SELECT ord, COALESCE((
      SELECT string_agg(seg->>'text', '' ORDER BY seg_ord)
      FROM jsonb_array_elements(para->'segments') WITH ORDINALITY AS s(seg, seg_ord)
    ), '') AS line_text
    FROM jsonb_array_elements(COALESCE(paras, '[]'::jsonb)) WITH ORDINALITY AS p(para, ord)
  ) lines;
$$ LANGUAGE sql IMMUTABLE;

-- Derive title/body from a V2 graphic (mirrors deriveContentLegacyFields).
CREATE OR REPLACE FUNCTION pg_temp.derive_v2_fields(graphic JSONB) RETURNS JSONB AS $$
DECLARE
  origin TEXT := graphic->>'originPreset';
  title_text TEXT := '';
  body_text TEXT := '';
  el JSONB;
  el_id TEXT;
  title_id TEXT := NULL;
BEGIN
  IF origin = 'quote' THEN
    FOR el_id, el IN SELECT key, value FROM jsonb_each(graphic->'elements') LOOP
      IF el->>'kind' = 'text' AND el->>'role' = 'attribution' THEN
        title_text := btrim(pg_temp.paragraphs_to_text(el->'paragraphs'));
      ELSIF el->>'kind' = 'text' AND el->>'role' = 'quote' THEN
        body_text := pg_temp.paragraphs_to_text(el->'paragraphs');
      END IF;
    END LOOP;
  ELSE
    FOR el_id IN SELECT value FROM jsonb_array_elements_text(graphic->'readingOrder') LOOP
      el := graphic->'elements'->el_id;
      IF el IS NULL OR el->>'kind' <> 'text' THEN CONTINUE; END IF;
      IF el->>'role' = 'title' AND title_id IS NULL THEN
        title_id := el_id;
        title_text := btrim(pg_temp.paragraphs_to_text(el->'paragraphs'));
      ELSE
        body_text := CASE WHEN body_text = '' THEN pg_temp.paragraphs_to_text(el->'paragraphs')
          ELSE body_text || E'\n' || pg_temp.paragraphs_to_text(el->'paragraphs') END;
      END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('title', title_text, 'body', body_text);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Convert one content slide data document to canonical V2.
-- Returns the new data JSONB, or NULL when the document is unrecoverable
-- (classic with legacy imageId, invalid or future schema): the caller then
-- removes the slide row.
CREATE OR REPLACE FUNCTION pg_temp.convert_content_to_v2(slide_data JSONB, slide_image_id TEXT, slide_id TEXT)
RETURNS JSONB AS $$
DECLARE
  graphic JSONB := slide_data->'graphic';
  ver INT;
  preset TEXT;
  elements JSONB;
  elem JSONB;
  elem_id TEXT;
  new_graphic JSONB;
  new_elements JSONB := '{}'::jsonb;
  new_element_order JSONB := '[]'::jsonb;
  orig_order JSONB;
  title_id TEXT;
  text_id TEXT;
  quote_id TEXT := NULL;
  attribution_id TEXT := NULL;
  derived JSONB;
BEGIN
  -- Already canonical V2: leave untouched.
  IF graphic IS NOT NULL AND jsonb_typeof(graphic) = 'object'
     AND (graphic->>'schemaVersion')::INT = 2 THEN
    RETURN slide_data;
  END IF;

  -- Classic content without graphic.
  IF graphic IS NULL THEN
    -- Classic slides with a legacy imageId have no proven canonical
    -- geometry: unrecoverable, signal deletion.
    IF slide_image_id IS NOT NULL THEN RETURN NULL; END IF;
    title_id := 'legacy-title-' || substr(md5(slide_id || ':title'), 1, 24);
    text_id := 'legacy-text-' || substr(md5(slide_id || ':text'), 1, 24);
    new_elements := jsonb_build_object(
      title_id, jsonb_build_object(
        'id', title_id, 'kind', 'text', 'role', 'title',
        'rect', jsonb_build_object('x', 80, 'y', 220, 'width', 1440, 'height', 180),
        'paragraphs', pg_temp.text_to_paragraphs(COALESCE(slide_data->>'title', '')),
        'fontSize', 60, 'color', '#282E3E', 'align', 'center',
        'fontFamily', 'dm-sans', 'lineHeight', 1.2, 'rotation', 0
      ),
      text_id, jsonb_build_object(
        'id', text_id, 'kind', 'text', 'role', 'text',
        'rect', jsonb_build_object('x', 80, 'y', 440, 'width', 1440, 'height', 280),
        'paragraphs', pg_temp.text_to_paragraphs(COALESCE(slide_data->>'body', '')),
        'fontSize', 30, 'color', '#282E3E', 'align', 'center',
        'fontFamily', 'dm-sans', 'lineHeight', 1.2, 'rotation', 0
      )
    );
    new_graphic := jsonb_build_object(
      'schemaVersion', 2,
      'background', '#FFFFFF',
      'elements', new_elements,
      'elementOrder', jsonb_build_array(title_id, text_id),
      'readingOrder', jsonb_build_array(title_id, text_id)
    );
    derived := pg_temp.derive_v2_fields(new_graphic);
    RETURN jsonb_build_object(
      'type', 'content',
      'title', derived->>'title',
      'body', derived->>'body',
      'graphic', new_graphic
    );
  END IF;

  -- Non-object or missing schemaVersion: unrecoverable.
  IF jsonb_typeof(graphic) <> 'object' OR graphic->>'schemaVersion' IS NULL THEN
    RETURN NULL;
  END IF;

  ver := (graphic->>'schemaVersion')::INT;

  -- Future or unknown schema: unrecoverable.
  IF ver <> 1 THEN RETURN NULL; END IF;

  -- Graphic V1 -> V2 conversion (mirrors convertGraphicV1ToV2).
  preset := graphic->>'preset';
  elements := graphic->'elements';
  orig_order := graphic->'elementOrder';
  IF elements IS NULL OR orig_order IS NULL THEN RETURN NULL; END IF;

  -- Locate quote/attribution for linkedQuote on quote presets.
  IF preset = 'quote' THEN
    FOR elem_id, elem IN SELECT key, value FROM jsonb_each(elements) LOOP
      IF elem->>'kind' = 'text' AND elem->>'role' = 'quote' THEN quote_id := elem_id; END IF;
      IF elem->>'kind' = 'text' AND elem->>'role' = 'attribution' THEN attribution_id := elem_id; END IF;
    END LOOP;
  END IF;

  -- Rebuild elements: add rotation:0, linkedQuote for quote presets.
  FOR elem_id, elem IN SELECT key, value FROM jsonb_each(elements) LOOP
    elem := elem || jsonb_build_object('rotation', 0);
    IF preset = 'quote' AND quote_id IS NOT NULL AND attribution_id IS NOT NULL
       AND elem_id = quote_id THEN
      elem := elem || jsonb_build_object('linkedQuote',
        jsonb_build_object('quoteId', quote_id, 'attributionId', attribution_id));
    END IF;
    new_elements := new_elements || jsonb_build_object(elem_id, elem);
  END LOOP;

  -- Paint order for V1: images first, then texts, each following the
  -- original elementOrder. Reading order: original elementOrder.
  FOR elem_id IN SELECT value FROM jsonb_array_elements_text(orig_order) LOOP
    IF new_elements->elem_id IS NOT NULL AND new_elements->elem_id->>'kind' = 'image' THEN
      new_element_order := new_element_order || jsonb_build_array(elem_id);
    END IF;
  END LOOP;
  FOR elem_id IN SELECT value FROM jsonb_array_elements_text(orig_order) LOOP
    IF new_elements->elem_id IS NOT NULL AND new_elements->elem_id->>'kind' = 'text' THEN
      new_element_order := new_element_order || jsonb_build_array(elem_id);
    END IF;
  END LOOP;

  new_graphic := jsonb_build_object(
    'schemaVersion', 2,
    'background', COALESCE(graphic->>'background', '#FFFFFF'),
    'elements', new_elements,
    'elementOrder', new_element_order,
    'readingOrder', orig_order,
    'originPreset', preset
  );
  derived := pg_temp.derive_v2_fields(new_graphic);
  RETURN jsonb_build_object(
    'type', 'content',
    'title', derived->>'title',
    'body', derived->>'body',
    'graphic', new_graphic
  );
END;
$$ LANGUAGE plpgsql;

-- Temporary table collecting media relations to rebuild after conversion:
-- (slide_id, element_id, media_id) for Slide and SessionSlide variants.
CREATE TEMP TABLE pg_temp.content_cutover_media (
  slide_id TEXT NOT NULL,
  element_id TEXT NOT NULL,
  media_id TEXT NOT NULL
);

-- Convert active Slides. Unrecoverable documents are deleted and deck
-- positions re-numbered afterwards.
CREATE TEMP TABLE pg_temp.content_cutover_deleted (slide_id TEXT PRIMARY KEY, deck_id TEXT NOT NULL);

UPDATE "Slide" s
SET data = pg_temp.convert_content_to_v2(s.data, s."imageId", s.id),
    "imageId" = NULL,
    version = s.version + 1
WHERE s.type = 'content'
  AND (s.data->'graphic' IS NULL OR (s.data->'graphic'->>'schemaVersion')::INT = 1)
  AND pg_temp.convert_content_to_v2(s.data, s."imageId", s.id) IS NOT NULL;

-- Collect media relations from converted V2 graphics (image elements with
-- assetId) for slides that were V1 (they used Slide.imageId before).
INSERT INTO pg_temp.content_cutover_media (slide_id, element_id, media_id)
SELECT s.id, elem.key, elem.value->>'assetId'
FROM "Slide" s
CROSS JOIN LATERAL jsonb_each(s.data->'graphic'->'elements') AS elem
WHERE s.type = 'content'
  AND s.data->'graphic'->>'schemaVersion' = '2'
  AND elem.value->>'kind' = 'image'
  AND elem.value->>'assetId' IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "SlideMediaReference" r
    WHERE r."slideId" = s.id AND r."elementId" = elem.key
  );

-- Delete unrecoverable content slides (classic with imageId, invalid or
-- future schema). Only slides that could not be converted are removed.
INSERT INTO pg_temp.content_cutover_deleted (slide_id, deck_id)
SELECT s.id, s."deckId"
FROM "Slide" s
WHERE s.type = 'content'
  AND (s.data->'graphic' IS NULL OR (s.data->'graphic'->>'schemaVersion')::INT <> 2
       OR jsonb_typeof(s.data->'graphic') <> 'object');

DELETE FROM "Slide" s
USING pg_temp.content_cutover_deleted d
WHERE s.id = d.slide_id;

-- Re-number positions per deck to close gaps left by deletions.
WITH ranked AS (
  SELECT s.id, ROW_NUMBER() OVER (PARTITION BY s."deckId" ORDER BY s.position) - 1 AS new_pos
  FROM "Slide" s
  JOIN (SELECT DISTINCT deck_id FROM pg_temp.content_cutover_deleted) d
    ON d.deck_id = s."deckId"
)
UPDATE "Slide" s SET position = r.new_pos
FROM ranked r WHERE s.id = r.id;

-- Insert rebuilt media relations for converted slides.
INSERT INTO "SlideMediaReference" ("slideId", "elementId", "mediaId")
SELECT DISTINCT m.slide_id, m.element_id, m.media_id
FROM pg_temp.content_cutover_media m
JOIN "Slide" s ON s.id = m.slide_id
JOIN "Media" med ON med.id = m.media_id
ON CONFLICT ("slideId", "elementId") DO NOTHING;

-- Convert frozen SessionSlide copies with the same rules. Sessions that
-- reference a deleted slide keep their frozen copy converted when possible;
-- unrecoverable frozen copies are removed (their session stays intact).
CREATE TEMP TABLE pg_temp.content_cutover_session_deleted (
  session_id TEXT NOT NULL,
  slide_id TEXT NOT NULL,
  PRIMARY KEY (session_id, slide_id)
);

UPDATE "SessionSlide" ss
SET data = pg_temp.convert_content_to_v2(ss.data, ss."imageId", ss.id),
    "imageId" = NULL,
    "mediaId" = NULL
WHERE ss.type = 'content'
  AND (ss.data->'graphic' IS NULL OR (ss.data->'graphic'->>'schemaVersion')::INT = 1)
  AND pg_temp.convert_content_to_v2(ss.data, ss."imageId", ss.id) IS NOT NULL;

INSERT INTO pg_temp.content_cutover_session_deleted (session_id, slide_id)
SELECT ss."sessionId", ss.id
FROM "SessionSlide" ss
WHERE ss.type = 'content'
  AND (ss.data->'graphic' IS NULL OR (ss.data->'graphic'->>'schemaVersion')::INT <> 2
       OR jsonb_typeof(ss.data->'graphic') <> 'object');

DELETE FROM "SessionSlide" ss
USING pg_temp.content_cutover_session_deleted d
WHERE ss."sessionId" = d.session_id AND ss.id = d.slide_id;

-- Rebuild frozen media relations from converted V2 graphics.
INSERT INTO "SessionSlideMediaReference" ("sessionId", "slideId", "elementId", "mediaId")
SELECT DISTINCT ss."sessionId", ss.id, elem.key, elem.value->>'assetId'
FROM "SessionSlide" ss
CROSS JOIN LATERAL jsonb_each(ss.data->'graphic'->'elements') AS elem
JOIN "Media" med ON med.id = elem.value->>'assetId'
WHERE ss.type = 'content'
  AND ss.data->'graphic'->>'schemaVersion' = '2'
  AND elem.value->>'kind' = 'image'
  AND elem.value->>'assetId' IS NOT NULL
ON CONFLICT ("sessionId", "slideId", "elementId") DO NOTHING;

COMMIT;
