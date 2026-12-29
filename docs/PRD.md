# PRD — MainlandPortal Slide solution (working name)

Product requirements for the MVP. This document is the source of truth for scope. Anything not listed here is out of scope.

## 1. Positioning

AhaSlides-category product, positioned for the China market gap: existing Chinese tools (考考, 剥豆豆) are quiz-only; Western tools (AhaSlides, Kahoot, Mentimeter, Slido) are unreliable or blocked in mainland China. Our differentiator is the **presentation model** (a deck of mixed interactive slides), not quiz mechanics. Long-term intent: sell as a SaaS (freemium: public events free, paid plans for branding, exports, larger audiences).

## 2. Personas

- **Host / presenter:** corporate trainer, event MC, teacher. Prepares a deck in advance, presents on a projector, controls pacing from a laptop or phone. May be non-technical.
- **Participant:** answers from a phone browser. No account, no app install, joins in under 10 seconds via PIN or QR. Mixed Chinese/international audiences.
- **Organizer (later phase):** manages a team, branding, exports.

## 3. Core flows

1. Host signs in, creates a deck, adds slides (any order), optionally rehearses alone.
2. Host starts a live session from the beginning or a selected slide: the system generates a PIN and a join URL; the projector view shows a QR code. The selected frozen slide ID is stored in the lobby and survives reloads.
3. Participants join with PIN (or QR), pick a display name; host sees the lobby fill up in realtime.
4. Host advances, goes back, or jumps by frozen deck order from the private console, thumbnail rail, touch controls, or keyboard. Participants interact; results aggregate live on the projector. Revisited slides open in read-only review with their last authorized public view, without a new timer, draw, answer collection, or score attribution.
5. Session ends only through a distinct confirmed action: podium / summary for quiz-category (question) slides; results exportable. Participants see a thank-you screen. Closing a window, leaving fullscreen, or pressing Escape never ends the session.

## 4. Slide types (MVP)

All slides share: optional image (self-hosted upload), position in deck, per-slide settings (timer 5–300 s). Non-question slides have a title; question slides (quiz category) use the question text as their label — no separate title field.

| Type | Participant interaction | Live aggregate on projector | Notes |
|---|---|---|---|
| **Pick answer (MCQ)** | pick one or more of 2–4 answers, timed | answer distribution, correct answer reveal, leaderboard | single or multiple correct answers; strict answer-set scoring plus speed bonus, computed by the server |
| **Poll (single choice)** | pick one option | bar chart, vote count | no scoring, no timer required |
| **Word cloud** | submit 1–3 words | word cloud, live growing | client-side render; profanity-agnostic for MVP, length limit only |
| **Open text** | free text answer | wall of answers (newest first, capped display) | host can highlight an answer |
| **True/False** | tap True or False, timed | true/false distribution, correct answer reveal | scored like quiz |
| **Short answer** | type a word, timed | accepted answers + correct count at reveal | scored like quiz; 1–20 accepted answers per slide (matched case-insensitively), editable in the deck |
| **Correct order** | drag & drop 2–10 statements into the correct order, timed | correct order + correct count at reveal | scored like quiz; statements are authored in the correct order in the deck, served shuffled to players (per-participant display order) |
| **Match pairs** | drag each answer onto the matching prompt (2–10 pairs), timed | correct pairs + per-pair match count at reveal | scored like quiz (only a fully correct matching scores); pairs authored in the deck, answers served shuffled per participant |
| **Content** | none | static text, image or structured graphic | used for titles, instructions, section breaks |
| **Spinner wheel** | none (spectators) | wheel of participant names; host presses "spin", an animation ends on one randomly chosen participant | names appear live as participants join; the winner is selected server-side (random draw) and only the animation runs client-side; host can remove the winner from future spins on this slide (e.g. to draw several distinct people) |
| **Leaderboard** | none | top 10 after quiz-category slides and final podium | inserted automatically after each quiz-category slide |

Timer per slide optional (5–300 s), set by host; host can always advance manually. Content slides do not have a timer.

## 5. Scoring (question slides: pickanswer, true/false, short answer, correct order, match pairs)

- Correct answer without a timer: 500 points. With a timer: 500 + round(500 × remaining fraction), with the fraction clamped to 0–1. Multi-correct Pick answer requires the selected set to equal the correct set exactly.
- Wrong, incomplete or no answer: 0.
- Computed by the server at answer-reveal time from the frozen question origin and the server receipt timestamp; identical formula lives in `packages/shared` as a pure function with unit tests. Each participant/slide attribution is durable and unique, including zero points, so retries never award points twice.
- Leaderboard shown after each question slide (top 10, with the current player's own rank always visible on the player device) and a final podium.

## 6. Accounts and access (MVP)

- Host account: email + password (argon2), session cookies. Password reset by email later; magic link acceptable.
- Participants: no account. Display name only. A session PIN is 6 digits, unique among open sessions and reusable after the session ends.
- One live session = one room keyed by `GameSession.id`. Ending a session stops live play; frozen session data and exports remain available for authorized historical reads, and the public thank-you view is limited to the ended-session grace window.

## 7. Session state machine (server-authoritative)

`lobby → question(show) → question(locked/reveal) → results → [next slide | podium]`

- Host and participants emit intents; the server validates every transition and broadcasts state or state diffs. The canonical event names and payloads live in `packages/shared/src/socket-events.ts` and `docs/architecture.md` §4.
- Every host command carries a unique command ID and the observed navigation revision. The serialized server queue revalidates host, session, phase, slide, and revision. Identical retries are idempotent; stale commands, timers, answers, results, and slide events are rejected or ignored. A revision changes on every transition, so an old command remains stale even after an A → B → A round trip.
- Navigation has a `live` mode and a read-only `review` mode. First visits follow the normal slide rules. Review restores the persisted visit count, collection status, correction visibility, results, transient slide state, and last slide event. It never reopens collection or repeats scoring. Previous follows deck order, not click history; a command targeting the current slide is a no-op.
- Open scored questions keep their current guards. As an explicit product decision, Next closes an unanswered quiz without a timer when no automatic exit exists, applying the normal reveal and score attribution once before advancing. Previous and jumps never bypass an open quiz. Locked quizzes use the same closure effects for next, previous, and jumps.
- Late answers are rejected. Answer uniqueness and replacement follow each slide type's declarative `answerPolicy`.
- Reconnect uses `player:rejoin` with the PIN and rotating reconnect token; the player receives a full current `state` snapshot with the slide, score and submitted answer.

## 8. Out of scope for MVP (phase 2+)

- Payments, plans, multi-tenant organizations, team features
- Slide templates/themes marketplace, custom branding
- SSO (OIDC), SAML
- Moderate content / profanity filtering beyond length caps
- Native apps; PWA installability is enough for MVP
- Scheduling, asynchronous (self-paced) modes

## 9. Success criteria for MVP

- A host with no training runs a 10-slide session for 50 participants without assistance.
- Player join-to-interaction under 10 s on a Chinese 4G connection.
- 200 concurrent participants on one VM without errors (load test).
- Zero runtime requests to any domain outside our origin (audited via network log).
- Session survives: host refresh mid-session, player airplane-mode toggles and server process restart (in-memory rooms rebuilt from PostgreSQL; Redis remains optional for rate limiting and future scale-out).
