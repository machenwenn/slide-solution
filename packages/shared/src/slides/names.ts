import { t, type StringKey } from "../i18n";

import type { SlideTypeName } from "./index";

// Exhaustive, compile-checked mapping between the internal slide type ids
// (stable in DB and on the wire) and their localized UI keys. The maps are
// Records over SlideTypeName, so adding a slide type without translations is a
// type error. Resolved through t() at render time so the active locale is
// always followed — never cached at import time.

const NAME_KEYS: Record<SlideTypeName, StringKey> = {
  pickanswer: "slide_type_name_pickanswer",
  truefalse: "slide_type_name_truefalse",
  correctorder: "slide_type_name_correctorder",
  matchpairs: "slide_type_name_matchpairs",
  shortanswer: "slide_type_name_shortanswer",
  poll: "slide_type_name_poll",
  wordcloud: "slide_type_name_wordcloud",
  opentext: "slide_type_name_opentext",
  content: "slide_type_name_content",
  spinner: "slide_type_name_spinner",
  leaderboard: "slide_type_name_leaderboard",
};

const DESC_KEYS: Record<SlideTypeName, StringKey> = {
  pickanswer: "slide_type_desc_pickanswer",
  truefalse: "slide_type_desc_truefalse",
  correctorder: "slide_type_desc_correctorder",
  matchpairs: "slide_type_desc_matchpairs",
  shortanswer: "slide_type_desc_shortanswer",
  poll: "slide_type_desc_poll",
  wordcloud: "slide_type_desc_wordcloud",
  opentext: "slide_type_desc_opentext",
  content: "slide_type_desc_content",
  spinner: "slide_type_desc_spinner",
  leaderboard: "slide_type_desc_leaderboard",
};

/** Localized display name of a slide type (editor modal, badges, lists...).
 *  Accepts any string (wire/DB types are typed as string): unknown ids fall
 *  back to the raw code so diagnostics keep working. */
export function slideTypeName(type: string): string {
  const key = (NAME_KEYS as Record<string, StringKey | undefined>)[type];
  return key ? t(key) : type;
}

/** Localized one-line help text of a slide type (editor modal cards).
 *  Unknown ids fall back to an empty string. */
export function slideTypeDesc(type: string): string {
  const key = (DESC_KEYS as Record<string, StringKey | undefined>)[type];
  return key ? t(key) : "";
}
