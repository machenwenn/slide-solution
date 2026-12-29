# MainlandPortal Slide solution for events

**Live presentation & interaction platform** (AhaSlides/Kahoot category) designed from day one to run reliably **inside mainland China**, and built to be sold as a SaaS.

https://mainlandportal.com

- Host presents a deck of interactive slides on the big screen; participants join instantly from their phone via PIN or QR code — no account, no app install
- MVP live: host auth, deck editor with all 11 slide types, live sessions over Socket.IO (PIN/QR join, selected-slide launch, previous/next/frozen-ID navigation, private thumbnail rail, keyboard controls, durable read-only review, server-authoritative scoring, reconnect recovery, live reactions, CSV export, rate limiting), UI in 4 languages (`en`, `fr`, `de`, `zh-CN` — YAML files)
- Slide types are plugins: adding one touches only `packages/shared/src/slides/`, `apps/web/src/server/realtime/slide-handlers/` and `apps/web/src/components/slides/` — never the engine, the socket contract or the pages (`docs/architecture.md` §5, ADR 0005)
- Fully self-hosted on a single server: no external CDN, no blocked third-party service (audited in CI)
- Roadmap: `docs/roadmap.md` — MVP phase; next step is the first production deploy (`docs/deployment.md`)

## Repository layout

pnpm workspaces monorepo (rationale in `docs/architecture.md` §2):

```
apps/web/                        @slide-solution/web — the single deployable (Next.js 15, App Router)
  server.mts                     custom server: Next.js HTTP + Socket.IO on the same port (3001)
  src/app/                       pages: /login, /presentations, /presentations/[id], /host/[pin], /play, /s/[pin] (projector), /api/trpc
  src/server/                    tRPC routers (auth, decks, sessions), Prisma client, signed session cookie, rate limiting
  src/server/realtime/           Socket.IO server: generic engine + rooms by GameSession.id + per-slide-type handlers
                                 (slide-handlers/<type>.ts), crash recovery from Postgres
  src/components/slides/         per-slide-type UI (editor, projector, player, host) + registry
  src/lib/                       client socket + tRPC setup
packages/shared/                 @slide-solution/shared — Socket.IO event contracts, slides/<type>.ts declarative
                                 definitions (Zod schemas, pure aggregates, behavior flags), session state
                                 machine, pure quiz scoring/reveal, unit-tested
packages/ui/                     @slide-solution/ui — shared React components
prisma/                          schema.prisma + migrations (reviewed like code)
scripts/                         deploy.sh, backup.sh, load-test.mjs, smoke-*.mjs, audit-external-calls.mjs
deploy/                          systemd unit + nginx config for plain-VM deploys
docs/                            PRD, architecture, roadmap, deployment, ADRs — see documentation map below
AGENTS.md / CLAUDE.md            context and rules for AI coding agents (start here)
```

Root config: `package.json` (workspace scripts: `dev`, `build`, `test`, `typecheck`, `db:*`), `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.base.json`, `.nvmrc` (Node 24), `.npmrc` (npmmirror registry for China builds), `.env.example`.

## Documentation map

The [complete documentation map](docs/README.md) separates canonical guides,
operations runbooks, settled decisions and historical acceptance evidence.

| File | Role |
|---|---|
| `AGENTS.md` | Context, non-negotiable constraints and conventions for AI agents — read this first |
| `DESIGN.md` | Visual design system and accessibility rules |
| `docs/PRD.md` | Product scope and success criteria |
| `docs/architecture.md` | Stack, data model, realtime protocol and plugin architecture |
| `docs/testing.md` | Test levels, reproduction steps, local outputs and evidence retention |
| `docs/acceptance.md` | Capability matrix with reproducible checks and historical results |
| `docs/performance.md` | Compact performance references with protocols and limitations |
| `docs/ci.md` | CI isolation, merged-report gates and verification evidence |
| `docs/deployment.md` | Plain-VM deployment, migrations, backups and post-deploy checks |

## Stack (summary)

TypeScript (strict) · Next.js 15 (App Router) on a custom Node server · Socket.IO · tRPC · PostgreSQL + Prisma · Redis (reserved for scale-out and rate limits) · Tailwind CSS · Vitest · Playwright (e2e) · self-hosted fonts. Production deploy: plain processes under systemd behind nginx on one Linux VM — no Docker (ADR 0001). Full rationale: `docs/architecture.md`.

## Local development

Prerequisites: Node.js 24 (see `.nvmrc`), pnpm 12 (`packageManager` in `package.json`), and local PostgreSQL running.

```bash
cp .env.example .env          # then edit it: real DATABASE_URL credentials, SESSION_SECRET, NEXT_PUBLIC_APP_URL, NEXT_PUBLIC_APP_NAME
pnpm install --frozen-lockfile
pnpm db:generate              # Prisma client
pnpm db:migrate               # applies prisma/migrations
pnpm typecheck && pnpm test
pnpm build                    # production build
pnpm --filter @slide-solution/web start   # serves http://localhost:3001
# or, for hot reload on the same port:
pnpm dev
pnpm db:studio                # web UI to inspect the database
```

- The app listens on port **3001** (`PORT` env, default 3001); make sure nothing else uses it.
- Sign in at http://localhost:3001/login or register at `/register` (a seeded QA account is available after `pnpm db:seed`: `qa-tester@admin.com` / `adminadmin`), then manage decks at `/presentations`; your account page is `/profile`.
- E2E: `pnpm e2e` against a running server (specs in `e2e/`, shared flows in `e2e/support/test-utils.ts`); install browsers once with `pnpm e2e:install` (in mainland China: `PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright pnpm e2e:install`). Playwright boots the dev server itself (with a relaxed auth rate budget via `AUTH_RATE_LIMIT_MAX`) unless one already answers on `E2E_BASE_URL`; set `E2E_NO_WEBSERVER=1` to use an external server.
- Realtime smoke tests against a running server: `SMOKE_URL=http://localhost:3001 node scripts/smoke-roster.mjs` (also `smoke-pin-reuse.mjs`, `smoke-session.mjs`, `PLAYERS=200 node scripts/load-test.mjs`). Run `smoke-session.mjs` LAST: it deliberately exhausts the per-IP auth rate limit (10/min). The other smokes retry register on 429.
- **Postgres is required locally** (no fallback — Prisma needs it). Redis is NOT: without `REDIS_URL` the rate limiter falls back to a per-process in-memory store, which is enough for smokes. No Docker anywhere (ADR 0001): on Windows use the native PostgreSQL installer or WSL2, create the db with `sudo -u postgres psql -c "CREATE DATABASE slide_solution;"`, and point `DATABASE_URL` at it.
- UI strings live in `packages/shared/src/i18n/locales/*.yaml` (one file per language); after editing them run `pnpm i18n:gen` and commit the regenerated `generated.ts` (`pnpm i18n:check` verifies freshness in CI).
- Live room state is in-memory, mirrored to Postgres on every transition (`recoverRooms()` on boot); Redis is reserved for scale-out and rate limits.

## Status

**MVP phase.** Core platform is done and CI-green: supply-chain-checked install, i18n parity, typecheck, unit tests, integration smokes, three isolated E2E shards with a verified merged report, load tests, external-call audit and exact-base player-bundle reports. Next: first production release on a China VM (`docs/deployment.md`), the ten-run CI timing evaluation (`docs/ci.md`), then new slide types via the plugin path.
