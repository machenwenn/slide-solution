# Architecture — MainlandPortal Slide solution (working name)

Technical architecture for the MVP. Read together with `AGENTS.md` (constraints) and `docs/PRD.md` (scope).

## 1. Stack summary

| Layer | Choice | Rationale |
|---|---|---|
| Language | TypeScript (strict) | one language across the whole team (international) |
| Web app | Next.js (App Router), monorepo via pnpm workspaces | host console + player + API in one deployable; SSR not critical, simplicity is |
| Realtime | Socket.IO with Redis adapter | rooms by PIN, broadcast diffs, reconnect recovery; adapter enables multi-instance later |
| API | tRPC colocated in the Next.js app | types end-to-end without codegen |
| Database | PostgreSQL 16 + Prisma | relational fit for decks/slides/sessions; migrations as reviewable files |
| Cache & recovery | Redis 7 | live room state (so a process restart recovers sessions), rate limiting, pub/sub adapter |
| Media | local disk served behind nginx; object storage (Alibaba OSS) later | no S3/blocked providers |

## 2. Monorepo layout

```
apps/web/            Next.js app (host console, player, API routes, tRPC)
packages/shared/     Socket.IO event contracts, slide type definitions, scoring pure functions
packages/ui/         shared React components (slide renderers, charts)
prisma/schema.prisma data model
scripts/             deploy, backup, load-test helpers
```

## 3. Data model (Prisma, simplified)

- `User` — host accounts (email, passwordHash, createdAt)
- `Deck` — belongs to User (title, createdAt)
- `Slide` — belongs to Deck, ordered (`position`), polymorphic: `type` + `data Json` validated per slide type; per-slide settings (timerSeconds, imageId)
- `Media` — uploaded assets (path, mime, size, ownerDeckId)
- `GameSession` — a live run of a Deck (deckId, pin (6-digit, unique among open sessions), status: lobby|running|ended, startedAt, endedAt)
- `Participant` — (sessionId, displayName, joinedAt, lastSeenAt, score, reconnectToken)
- `Answer` — (participantId, slideId, payload Json, receivedAt, points) ; unique (participantId, slideId)

Design notes: keep `Slide.data` schema-validated with Zod per slide type in `packages/shared`; keep scoring results denormalized on `Answer.points` for cheap leaderboard reads; `GameSession` live state (current slide index, phase, timers) lives in Redis, persisted to Postgres at slide transitions so a crash loses at most one transition.

## 4. Realtime protocol (Socket.IO)

A single namespace; roles are separated by room membership and event permissions:

- Room `session:{pin}` — every socket of a session (host screen, projector screen, players)
- Server broadcasts: `state` (full snapshot on join/reconnect), `state_diff` (slide change, phase change), `lobby_update` (participant list), `results` (aggregates at reveal), `leaderboard`, `podium`
- Host emits: `host:start`, `host:next`, `host:reveal`, `host:lock`, `host:highlight` (payload: answerId), `host:end`
- Player emits: `player:join` (pin, displayName) → returns participantId + reconnectToken; `player:answer` (slideId, payload); `player:leave`
- Server rules: validate every emit against current phase; ignore late/duplicate answers for quiz slides; replace-before-reveal allowed for poll/text; `player:answer` accepted only if `slideId === currentSlideId` and phase is `show`.

Reconnect: on `connection`, if a socket presents a valid reconnectToken, reattach to participant, send `state` snapshot. State snapshots are idempotent and complete — clients never guess.

Timer: server-side only (Redis key with TTL, or in-process with periodic sync); clients display a countdown from timestamps broadcast in state, never from their own timer start.

## 5. Slide type system

```ts
interface SlideTypeDefinition<P, R> {
  type: string;
  playerPayload: ZodSchema<P>;        // validates participant input
  aggregate(submissions: P[]): R;     // server-side reducer, pure
  hostRender: React.FC<...>;
  playerRender: React.FC<...>;
}
```

Adding a slide type = implementing this interface + a Zod schema for authoring data + tests. No changes to the game engine.

## 6. Deployment

- Node 24 LTS via nvm or NodeSource; processes managed by **systemd** units: `livedeck-web.service` (Next.js on localhost:3001), plus Redis and PostgreSQL installed natively (apt) or managed (Alibaba RDS/Tair later).
- **nginx**: TLS (Let's Encrypt or provider cert), reverse proxy to Next.js, `upgrade` headers for WebSocket, gzip/brotli, static media serving with cache headers, rate limit on join and answer endpoints.
- Env via `/etc/livedeck.env` (systemd `EnvironmentFile`), secrets never in repo.
- One-command deploy: `scripts/deploy.sh` = pull, `pnpm install --frozen-lockfile`, `prisma migrate deploy`, `pnpm build`, `systemctl restart`, health check.
- Backups: `pg_dump` nightly cron to local disk + (later) OSS.
- Node installed and dependencies downloaded from npmmirror registry in China builds (`pnpm config set registry https://registry.npmmirror.com`) or built outside and shipped as artifacts.

## 7. Performance and scale targets

- 200 concurrent participants / VM (2 vCPU, 4 GB) for MVP; Redis adapter and stateless Next.js mean a second VM can be added behind nginx upstreams when needed.
- Player first load < 200 KB critical JS; images lazy; QR generated client-side.

## 8. Security (MVP level)

- argon2 password hashing; httpOnly SameSite cookies; CSRF-safe mutations.
- Rate limits: join attempts and answers per IP+session (Redis counters).
- Uploads: mime sniffing + size caps (images 10 MB), served with `X-Content-Type-Options: nosniff`; never execute uploads.
- No secrets in client bundles (Next.js server-only env access).
- Pin entropy: 6 digits is fine for 90-second-lived sessions; invalidate pins on session end.

## 9. Development plan (4 sprints)

1. **Sprint 0–1:** monorepo scaffold, auth (host accounts), deck editor with quiz + content slides, DB schema, `packages/shared` contracts. Wireframe-quality UI.
2. **Sprint 2:** session engine: rooms, lobby, host control loop, quiz slide live with scoring and leaderboard, player join by PIN, reconnect recovery.
3. **Sprint 3:** remaining slide types (poll, word cloud, open text), podium, CSV export, QR join, mobile polish, i18n-ready string layer.
4. **Sprint 4:** hardening: load test (200 players), rate limiting, backups, deploy scripts, external-network audit (zero calls outside origin), first deployment on a China VM.
