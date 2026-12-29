# Architecture — MainlandPortal Slide solution (working name)

Technical architecture for the MVP. Read together with `AGENTS.md` (constraints) and `docs/PRD.md` (scope).

## 1. Stack summary

| Layer | Choice | Rationale |
|---|---|---|
| Language | TypeScript (strict) | one language across the whole team (international) |
| Web app | Next.js (App Router), monorepo via pnpm workspaces | host console + player + API in one deployable; SSR not critical, simplicity is |
| Realtime | Socket.IO | rooms by `GameSession.id`, broadcast diffs and reconnect recovery; a Redis adapter remains a scale-out evolution |
| API | tRPC colocated in the Next.js app | types end-to-end without codegen |
| Database | PostgreSQL + Prisma | relational fit for decks/slides/sessions; CI currently validates PostgreSQL 16, with PostgreSQL 17 also covered by acceptance evidence |
| Cache & rate limits | In-memory rooms mirrored to PostgreSQL; optional Redis | live rooms are rebuilt from PostgreSQL after restart; CI uses Redis 7 for rate limiting, and a Redis room adapter remains a scale-out evolution |
| Media | local disk served behind nginx; object storage (Alibaba OSS) later | no S3/blocked providers |

## 2. Monorepo layout

```
apps/web/                        Next.js app (host console, player, projector, API routes, tRPC)
  src/server/realtime/           Socket.IO engine (generic) + slide-handlers/<type>.ts (per-type runtime)
  src/components/slides/         per-slide-type UI components (editor, projector, player, host) + registry
packages/shared/                 Socket.IO event contracts, slides/<type>.ts declarative definitions, scoring
packages/ui/                     shared React components (spinner wheel canvas, ...)
prisma/schema.prisma             data model
scripts/                         ci/{checks,e2e,bundle}, bench, load, media, i18n, smoke/{session,media}, ops
```

## 3. Data model (Prisma, simplified)

- `User` — host accounts (email, passwordHash, authVersion, createdAt)
- `Deck` — belongs to User (title, createdAt)
- `Slide` — belongs to Deck, ordered (`position`), polymorphic: `type` + `data Json` validated per slide type; per-slide settings (timerSeconds, imageId)
- `Media` — uploaded assets (path, mime, size, ownerDeckId)
- `GameSession` — a live run of a Deck (deckId, pin (6-digit, unique **among open sessions only** — enforced by the partial unique index `GameSession_pin_active_unique (pin) WHERE status <> 'ended'`, so an ended session's PIN is reusable and the space is not limited to 10^6 total sessions), status: lobby|running|ended, startedAt, endedAt, slideShownAt, phaseEndsAt). `startSlideId` stores the optional frozen launch target, `navigationRevision` invalidates stale work, `navigationMode` distinguishes live from read-only review, and bounded `slideProgress` JSON stores each visited slide's collection, correction, results, timer origin, transient state, and last event.
- `SessionCommand` — (sessionId, commandId, payloadHash, navigationRevision) makes host-command retries idempotent. The command row is written in the same transaction as the corresponding session/progress transition or score attribution.
- `Participant` — (sessionId, displayName, joinedAt, lastSeenAt, score, reconnectToken)
- `Answer` — (participantId, slideId, payload Json, receivedAt, points) ; unique (participantId, slideId)
- `ScoreAttribution` — durable unique marker (sessionId, slideId, participantId) with points and resulting total, including zero-point and absent-answer attributions

Design notes: structural slide mutations lock the deck row, re-read ownership and `structureVersion`, compute a pure ID permutation and persist only changed positions in a collision-free two-phase transaction; see `docs/deck-ordering.md`. Keep `Slide.data` schema-validated with Zod per slide type in `packages/shared`; keep scoring results denormalized on `Answer.points` for cheap leaderboard reads; `GameSession` live state (current slide index, phase, timers) is held in memory and mirrored to Postgres at every transition so restart recovery loses at most one transition. Entering `show` persists `slideShownAt` with the phase, slide index and `phaseEndsAt` in one update. Recovery reuses that origin, or reconstructs it only when a frozen duration and deadline make the deduction certain; an uncertain timed reveal is refused. Score attribution locks the session, verifies the expected phase and slide, reads persisted answers, writes unique attribution markers and participant totals, and commits the transition before results or leaderboard publication. Retries read the acquired markers instead of incrementing again, and a publication failure reloads memory from Postgres.

Historical session reads, speaker notes and CSV exports resolve `GameSession.id` together with the authenticated `hostId`, never an ambiguous PIN. They use frozen session data, so deck deletion and PIN reuse cannot change the result. Profile and console links carry `sessionId`, exports include a `session_id` metadata row and filenames use that ID. CSV text cells share one escaper: formula prefixes (including fullwidth variants and prefixes after whitespace or controls) and leading tabs/CR/LF are prefixed with an apostrophe before RFC 4180 quoting. Finite numbers produced by the server remain numeric and are never formula-neutralized.

## 4. Realtime protocol (Socket.IO)

A single namespace; roles are separated by room membership and event permissions:

- Room `session:{sessionId}` — every socket of one precise `GameSession.id` (host screen, projector screen, players); sockets revalidate this identity after asynchronous work
- Server broadcasts: `state` (full snapshot on join/reconnect, includes `slideState` and `reactions`), `state_diff` (slide change, phase change, `slideState` patch), `lobby_update` (participant list), `results` (aggregate + type-specific `extras` at reveal and, for live types, on each answer), `leaderboard`, `podium`, `slide:event` (type-specific event, e.g. `spin_result`), `reaction` (live emoji reaction: `{ type, counts }` with the full per-type tally)
- Host emits: `host:start`, `host:next`, `host:navigate`, `host:reveal`, `host:lock`, `host:end`, and `host:action`. Every command carries `{ commandId, navigationRevision }`; navigation targets are `{ kind: "next" }`, `{ kind: "previous" }`, or `{ kind: "slide", slideId }`. `host:action` also carries `{ action, payload? }` and is dispatched to the **current slide type's handler** only in live mode (e.g. `spin`, `spin_remove`, `highlight`). Participant kick is disabled and has no socket contract.
- Player emits: `player:join` (pin, displayName) → returns participantId + reconnectToken; `player:answer` (slideId, navigationRevision, payload); `player:react` (reaction type from `REACTION_TYPES` — server-counted, session-wide, accepted outside the lobby and before `ended`). The reaction row is persisted before the in-memory tally, broadcast or success acknowledgement; a write failure returns `persistence_failed` without changing the tally or anti-flood timestamp.
- Server rules: validate every emit against current phase; answer acceptance follows the slide type's `answerPolicy` (`none` / `once` / `replace`); `player:answer` accepted only if `slideId === currentSlideId` and phase is `show`; `host:action` is rejected with `wrong_slide` unless the current slide type implements that action. `player:join` / `player:rejoin` are accepted at any moment of a session — lobby or any live phase — and only rejected once the session is `ended`; a late joiner receives the current snapshot and may answer the slide on screen. Join is additionally rejected with `session_full` beyond 1000 participants; admission locks the session row, rechecks status, counts persisted participants and inserts in one short PostgreSQL transaction, while rejoin never consumes a slot.
- Host actions, host intents and timer ticks share the per-session execution queue. They capture the targeted phase, slide, mode, and navigation revision, then revalidate socket identity, host membership, session identity and that position at execution; stale commands are acknowledged as rejected. A failed task releases the queue, and each session has an independent queue. Results, leaderboards, state diffs, and slide events carry the revision so clients can reject late publications after A → B → A.
- First slide entry creates durable progress and starts the normal server timer. Leaving persists collection and correction visibility before broadcast. Returning enters read-only review, restores the last authorized phase/results/slide event, clears the timer, and disables host actions and answer collection. Review results are rebuilt without a score transition. Public snapshots contain only the current slide; the bounded frozen deck and thumbnails are available separately only through the authenticated host API.
- Spinner draws use the same connected-participant snapshot as the broadcast roster, minus the current slide's exclusions. The winner, `eligibleIds` and broadcast event come from that single snapshot while the session queue is held; an empty list returns `no_eligible`. A successful rejoin removes that participant from the current exclusion list in the same serialized operation, before any subsequent broadcast or draw; disconnecting a tab does not restore eligibility.
- `slideState` is a per-slide transient bag owned by the current slide type's handler (e.g. spinner exclusions, highlighted answer); it is reset on every slide change and broadcast inside `state` / `state_diff`.

Reconnect: the player's credential is the `reconnectToken` (UUID, stored in `Participant.reconnectToken` and in the browser localStorage per PIN). On every socket `connect` — drop, browser close, page refresh — the client automatically emits `player:rejoin` with that token and the PIN; the server validates the token, participant, session and PIN together, then reattaches the SAME participant (pseudo, score, answers) and sends a `state` snapshot. An ended session is resolved only from the authenticated participant token during its grace window, never from a reused PIN. The token stays valid for the whole session plus the ended-grace window (10 min), then rejoin is refused. The token is a bearer credential and is ROTATED on every successful rejoin: the ack carries the new token (the client persists it to localStorage), the old one no longer matches and is revoked; rotation uses a conditional atomic update on participant, session, PIN and the presented token inside the per-session queue, so only one successor can consume a token. Across tabs, the client rereads the current stored token before accepting an acknowledgement: a late success cannot overwrite a newer rotation, a late failure cannot erase it, and a rejected attempt retries a newer token when another tab has already stored one. Rejoin is rate limited per IP AND per token hash, and every rejoin is audited (`Participant.rejoinCount` / `lastRejoinAt`). The raw token is kept in Postgres (not a hash) on purpose: after a process restart the in-memory room is rebuilt from Postgres, so the raw token must be recoverable for rejoin to keep working across restarts. Identity is the session ID, never the displayName: two players may share a pseudo, each is a distinct participant row. State snapshots are idempotent and complete — clients never guess.

Roster vs persisted data: the broadcast `participants` list (host console, projector, lobby chips, spinner wheel) shows only CONNECTED players — a websocket disconnect removes the pseudo from those displays immediately when its last socket closes. The persisted session (Postgres rows: participant, score, answers) is never reduced: the leaderboard, results and the CSV export always include everyone, and a rejoin puts the pseudo back on screen with its score intact. Legacy `kickedAt` values are retained only as historical export metadata and never filter the roster, answers, reactions or spinner eligibility.

Multi-window: one participant (session ID) may be connected from SEVERAL sockets at once (several browser tabs/devices). The participant leaves the display roster only when its LAST socket disconnects (`socketIds` set per participant; same for the host's `hostSocketIds`).

Timer: server-side only; clients display a countdown from timestamps broadcast in state, never from their own timer start. Deadlines are persisted in PostgreSQL and re-armed after restart only in live mode. Each timer captures the navigation revision and is invalidated by navigation, lock, reveal, review, or session end.

## 5. Slide type system (plugin architecture)

Slide types are plugins in three layers; **the game engine, the socket contract and the screens are generic and never change when a slide type is added**.

**Layer 1 — declarative contract (`packages/shared/src/slides/<type>.ts`, registered in `slides/index.ts`):**

```ts
interface SlideTypeDefinition<D, P, A> {
  type: string;
  category: "quiz" | "content" | "interactive"; // deck-editor grouping; "quiz" = scored question slides (auto-insert a leaderboard slide after them)
  dataSchema: ZodSchema<D>;            // authoring data (stored in Slide.data)
  playerPayloadSchema: ZodSchema<P> | null; // participant input; null = none
  aggregate(payloads: P[], data: D): A;     // pure server-side reducer
  defaultData(): D;                    // editor "add slide" defaults
  answerPolicy: "none" | "once" | "replace"; // how answers are accepted
  liveResults: boolean;                // rebroadcast results on every answer
  revealOnAdvance: boolean;            // leaving the slide scores/emits results
  mask?(data: D, phase): unknown;      // what clients may see per phase
}
```

**Layer 2 — server runtime handler (`apps/web/src/server/realtime/slide-handlers/<type>.ts`, registered in its `index.ts`):**

```ts
interface SlideHandler {
  buildResults(ctx): Promise<ResultsPayload>;  // aggregate + extras + side effects (e.g. quiz scoring)
  hostActions?: Record<string, (payload, ctx) => Promise<HostActionOutcome>>; // per-slide host actions
}
```

The engine only delegates: `emitResults` → `getSlideHandler(slide.type).buildResults(...)`; `host:action` → the handler's `hostActions[action]`. The outcome may patch `slideState`, broadcast a `slide:event`, or refresh `results`.

**Layer 3 — UI components (`apps/web/src/components/slides/<type>.tsx`, registered in its `index.tsx`):**

```ts
interface SlideReadingComponents {
  projector: ComponentType<SlideViewProps>;       // big screen
  player:    ComponentType<SlideViewProps>;       // phone (onAnswer)
  host:      ComponentType<SlideViewProps>;       // host console (onAction)
}

interface SlideComponents extends SlideReadingComponents {
  editor: ComponentType<{ deckId, slide }>;       // deck editor form
}
```

Public surfaces look up `getSlideComponents(slide.type)` / `getSlideHandler(...)` and render reading components. The deck editor resolves author components through `components/slides/editor-index.ts`. Content registers only `SlideReadingComponents`; its author entry dynamically imports `content-editor.tsx` when mounted. Other question plugins retain their four-component contracts and existing modules. A complete reading/author split of those question modules is not claimed.

**Adding a slide type (checklist):**

1. `packages/shared/src/slides/<type>.ts` — schemas, payload, pure aggregate, flags, `defaultData`, optional `mask` + action payload schemas; register in `slides/index.ts` (adds it to `SLIDE_TYPES`).
2. `apps/web/src/server/realtime/slide-handlers/<type>.ts` — `buildResults` (+ optional `hostActions`); register in the handler `index.ts`.
3. `apps/web/src/components/slides/<type>.tsx` — reading components and the required editor for editable plugins; register in `index.tsx`. Content-style reading-only plugins register their author adapter separately in `editor-index.ts`.
4. Unit tests for the aggregate / scoring rules and the state-machine flags (Vitest).

No change to `engine.ts`, `socket.ts`, `session-machine.ts`, or any page. The registry contains 11 types: pickanswer, leaderboard, content, poll, wordcloud, opentext, spinner, truefalse, shortanswer, correctorder and matchpairs. Each definition also declares a `category` ("quiz" | "content" | "interactive") used for the deck-editor grouping; quiz-category slides auto-insert a leaderboard after them and are scored with the quiz formula at reveal time (`revealsAnswer` + `revealOnAdvance`).

## 6. Deployment

- Node 24 LTS via nvm or NodeSource; processes managed by **systemd** units (Next.js on localhost:3001), plus Redis and PostgreSQL installed natively (apt) or managed (Alibaba RDS/Tair later).
- **nginx**: TLS (Let's Encrypt or provider cert), reverse proxy to Next.js, `upgrade` headers for WebSocket, gzip/brotli, private media only through authorized application routes (no public disk alias), and rate limits on join and answer endpoints.
- One-command deploy: `scripts/deploy.sh` = pull, `pnpm install --frozen-lockfile`, `prisma migrate deploy`, `pnpm build`, `systemctl restart`, health check.
- Backups: `pg_dump` nightly cron to local disk + (later) OSS.
- Node installed and dependencies downloaded from npmmirror registry in China builds (`pnpm config set registry https://registry.npmmirror.com`) or built outside and shipped as artifacts.

## 7. Performance and scale targets

- 200 concurrent participants / VM (2 vCPU, 4 GB) for MVP; Redis adapter and stateless Next.js mean a second VM can be added behind nginx upstreams when needed.
- Track the player's initial JavaScript on production builds. Compare compressed bytes against the target branch, investigate material increases and preserve mobile join performance. The previous 200 kB figure was illustrative and is not a release gate; see `docs/player-bundle.md`. Images stay lazy and QR codes stay client-side.

## 8. Security (MVP level)

- argon2 password hashing; httpOnly SameSite cookies; CSRF-safe mutations. Signed host cookies carry the User's `authVersion`. Changing the password verifies the current password with Argon2, increments that version in the same update, revokes every older HTTP cookie and disconnects the account's registered host sockets; the current HTTP cookie is reissued at the new version. Host actions revalidate socket identity and membership inside the session queue. Anonymous participant reconnect tokens are separate credentials and are not revoked by a host password change.
- Rate limits (Redis fixed-window counters, memory fallback single-process): `join` **per PIN** (300/min — not per IP: at live events the venue Wi-Fi NAT shares one IP across hundreds of players) plus a **global** join budget (2000/min, anti PIN-enumeration); `rejoin` per IP 60/min; `answer` per participant+session 30/min; `react` per participant+session 20/10s + 0.5s anti-flood; `hostHello` per IP 30/min; `viewerHello` per IP 60/min — a rate-limited `viewerHello` gets the same `session_not_found` ack as an unknown PIN so the endpoint stays an enumeration dead end; `auth` per IP 10/min. Hard cap: 1000 participants per session (`session_full`). PIN enumeration is additionally impractical because the PIN space is only reusable-after-end but join codes are per-open-session and rate limited per PIN + globally.
- Stale-session reaper: sessions are only `ended` by an explicit `host:end`, so anything left open (host closed the tab, crash, deploy) is reaped automatically — lobby > 2 h, running > 12 h (`LOBBY_STALE_MS` / `RUNNING_STALE_MS` in `packages/shared`). The in-process janitor (`apps/web/src/server/realtime/janitor.ts`, every 5 min + once at boot) marks the rows `ended` **and** drops the in-memory room; `scripts/cleanup-stale-sessions.sh` (cron, see `docs/deployment.md` §5b) is the DB-level fallback with the same budgets. Without this, open rows pile up forever, each blocking its PIN (partial unique index) and being reloaded into memory by `recoverRooms()` on every restart. `phaseEndsAt` is persisted at every transition so a restart re-arms slide timers (`resumeRoomTimers`) instead of leaving a timed slide stuck in `show`.
- Moderation: participant kick is functionally disabled and no `host:kick` listener or client contract remains. The existing `Participant.kickedAt` column and CSV `kicked_at` field are preserved for historical data only; they do not control presence, eligibility or authorization. No participant row is deleted during a session. No ban: players join anonymously via PIN and there is no player-account identity to ban on (displayName is trivially changeable; IP is unreliable behind CGNAT). No IP-based restrictions anywhere: event attendees join from mixed venue-Wi-Fi/mobile networks, so IP allowlists would block legitimate users.
- PIN uniqueness is scoped to open sessions via a partial unique index (see §3); sessions are not limited to 10^6 total.
- Uploads: mime sniffing + size caps (images 10 MB), served with `X-Content-Type-Options: nosniff`; never execute uploads.
- No secrets in client bundles (Next.js server-only env access).

## 9. Development plan

Current priorities live in `docs/roadmap.md`. This file stays focused on technical design.
