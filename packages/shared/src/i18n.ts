// i18n-ready string layer. English is the only locale for now; adding a locale
// later means adding one data table (STRINGS.zh = {...}) — no code changes.
// Keys are typed, so a missing translation is a compile error, not a runtime
// hole. UI copy is English only (repo rule); translations arrive as data.

export const LOCALES = ["en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

const en = {
  // home
  "home.signed_in": "Signed in as {email}",
  "home.my_decks": "My decks",
  "home.sign_in": "Sign in",
  "home.sign_in_hint": "to manage your decks.",
  "home.sign_out": "Sign out",

  // login
  "login.tab_login": "Login",
  "login.tab_register": "Register",
  "login.email": "Email",
  "login.password": "Password (min 8 chars)",
  "login.submit_login": "Sign in",
  "login.submit_register": "Create account",
  "login.back_home": "Back to home",

  // decks list
  "decks.title": "My decks",
  "decks.empty": "No decks yet — create one above.",
  "decks.slides_count": "{count} slides",
  "decks.new_placeholder": "New deck title",
  "decks.create": "Create deck",
  "decks.back": "Back to my decks",
  "decks.not_found": "Deck not found",

  // deck editor
  "editor.my_decks": "My decks",
  "editor.start_live": "Start live session",
  "editor.starting": "Starting…",
  "editor.add_slide": "Add {type} slide",
  "editor.slide_item": "{position}. {title}",
  "editor.up": "Up",
  "editor.down": "Down",
  "editor.delete": "Delete",
  "editor.no_slides": "No slides yet.",
  "editor.select_slide": "Select a slide or add one.",
  "editor.slide_type": "{type} slide",
  "editor.untitled": "(untitled)",
  "editor.title": "Title",
  "editor.timer": "Timer (seconds, 5–300, empty = none)",
  "editor.timer_placeholder": "none",
  "editor.question": "Question",
  "editor.poll_question": "Poll question",
  "editor.options_quiz": "Options (2–4, radio = correct answer)",
  "editor.options_poll": "Options (2–8)",
  "editor.add_option": "Add option",
  "editor.body": "Body",
  "editor.prompt": "Prompt",
  "editor.save": "Save slide",

  // player (/play)
  "play.join_title": "Join a session",
  "play.pin_placeholder": "6-digit PIN",
  "play.name_placeholder": "Display name",
  "play.join": "Join",
  "play.status_line": "PIN {pin} — {count} player(s) — phase: {phase}",
  "play.time_left": "— {count}s left",
  "play.your_score": "— your score: {score}",
  "play.waiting": "Waiting for the host to start…",
  "play.question_fallback": "Question",
  "play.answer_submitted": "Answer submitted.",
  "play.change_vote": "You can change your vote until answers close.",
  "play.word_placeholder": "One word…",
  "play.add": "Add",
  "play.submit": "Submit",
  "play.locked": "Answers are closed.",
  "play.watch_wheel": "Watch the wheel on the big screen…",
  "play.winner": "Winner: {name}",
  "play.votes": "{count} vote(s)",
  "play.answers": "Answers",
  "play.leaderboard": "Leaderboard",
  "play.thanks": "Thanks for playing!",

  // projector (/s/[pin])
  "s.join_at": "Join at",
  "s.in_lobby": "{count} player(s) in the lobby",
  "s.connecting": "Connecting to session {pin}…",
  "s.not_found": "Session not found: {reason}",
  "s.answers_closed": "Answers closed…",
  "s.winner": "Winner: {name}",

  // host console (/host/[pin])
  "host.title": "Host console — PIN {pin}",
  "host.connecting": "Connecting as host…",
  "host.cannot_host": "Cannot host session {pin}: {reason}",
  "host.end_session": "End session",
  "host.end_now": "End now",
  "host.status_line": "Phase: {phase} — slide {current}/{total} — {count} player(s)",
  "host.time_left": "— {count}s left",
  "host.join_url": "Join URL:",
  "host.open_projector": "Open projector",
  "host.export_csv": "Export CSV",
  "host.start": "Start",
  "host.lock": "Lock answers",
  "host.reveal": "Reveal",
  "host.next": "Next",
  "host.end": "End",
  "host.slide_type": "{type} slide",
  "host.untitled": "(untitled)",
  "host.spin": "Spin the wheel",
  "host.winner": "Winner: {name}",
  "host.exclude": "Exclude from future spins",
  "host.answers_header": "Answers ({count}) — click to highlight",
  "host.highlight": "Highlight",
  "host.highlighted": "highlighted",
  "host.ended": "Session ended.",
} as const;

export type StringKey = keyof typeof en;

/** Locale -> key -> string. Every locale must define every key (type-enforced). */
export const STRINGS: Record<Locale, Record<StringKey, string>> = { en };

/**
 * Looks up a UI string and interpolates `{param}` placeholders.
 * Falls back to the default locale, then to the key itself.
 */
export function t(
  key: StringKey,
  params?: Record<string, string | number>,
  locale: Locale = DEFAULT_LOCALE,
): string {
  const table: Record<StringKey, string> =
    STRINGS[locale] ?? STRINGS[DEFAULT_LOCALE];
  let out = table[key] ?? STRINGS[DEFAULT_LOCALE][key] ?? key;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      out = out.replaceAll(`{${name}}`, String(value));
    }
  }
  return out;
}
