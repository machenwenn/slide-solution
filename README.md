# MainlandPortal Slide solution for events

**Live presentation & interaction platform** (AhaSlides/Kahoot category) designed from day one to run reliably **inside mainland China**, and built to be sold as a SaaS.

https://mainlandportal.com

- Host presents a deck of interactive slides on the big screen; participants join instantly from their phone: PIN or QR code, no account, no app install
- MVP implemented: host auth, deck editor with all MVP slide types (quiz, poll, word cloud, open text, content, spinner wheel), live sessions over Socket.IO (PIN join, QR, host control loop, server-authoritative scoring, reconnect recovery, podium, CSV export, rate limiting), i18n string layer with per-language YAML files (`en`, `zh-CN`)
- Slide types are plugins: adding one touches only `packages/shared/src/slides/`, `apps/web/src/server/realtime/slide-handlers/` and `apps/web/src/components/slides/` — never the engine, the socket contract or the pages (`docs/architecture.md` §5, ADR 0005)
- Everything (app, database, realtime, media, fonts) is self-hosted on a single server: no external CDN, no blocked third-party service
- Roadmap: see `docs/roadmap.md` — all 4 MVP sprints done; remaining manual step is the first live deploy on a China VM (`docs/deployment.md`)

## Repository layout

pnpm workspaces monorepo (rationale in `docs/architecture.md` §2):

```
apps/web/                        @slide-solution/web — the single deployable (Next.js 15, App Router)
  server.mts                     custom server: Next.js HTTP + Socket.IO on the same port (3001)
  src/app/                       pages: /login, /decks, /decks/[id], /host/[pin], /play, /s/[pin] (projector), /api/trpc
  src/server/                    tRPC routers (auth, decks, sessions), Prisma client, signed session cookie, rate limiting
  src/server/realtime/           Socket.IO server: generic engine + rooms by PIN + per-slide-type handlers
                                 (slide-handlers/<type>.ts), crash recovery from Postgres
  src/components/slides/         per-slide-type UI (editor, projector, player, host) + registry
  src/lib/                       client socket + tRPC setup
packages/shared/                 @slide-solution/shared — Socket.IO event contracts, slides/<type>.ts declarative
                                 definitions (Zod schemas, pure aggregates, behavior flags), session state
                                 machine, pure quiz scoring/reveal, unit-tested
packages/ui/                     @slide-solution/ui — shared React components (spinner wheel canvas)
prisma/                          schema.prisma + migrations (reviewed like code)
scripts/                         deploy.sh, backup.sh, load-test.mjs, smoke-session.mjs, audit-external-calls.mjs
deploy/                          systemd unit + nginx config for plain-VM deploys
docs/                            PRD, architecture, roadmap, deployment, ADRs — see documentation map below
AGENTS.md / CLAUDE.md            context and rules for AI coding agents (start here)
```

Root config: `package.json` (workspace scripts: `dev`, `build`, `test`, `typecheck`, `db:*`), `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.base.json`, `.nvmrc` (Node 24), `.npmrc` (npmmirror registry for China builds), `.env.example`.

## Documentation map

| File | Role |
|---|---|
| `AGENTS.md` | Context, non-negotiable constraints and conventions for AI agents — read this first |
| `CLAUDE.md` | Pointer to `AGENTS.md` for Claude Code |
| `docs/PRD.md` | Product requirements: scope, slide types, scoring, roles — source of truth for scope |
| `docs/architecture.md` | Stack, monorepo layout, data model, Socket.IO protocol, slide-type plugin system (§5), deployment |
| `docs/roadmap.md` | Sprint plan / execution order — living document, re-estimated each sprint |
| `docs/deployment.md` | Plain-VM production deploy (systemd, nginx, TLS, backups, post-deploy checks) |
| `docs/decisions/` | Architecture Decision Records (ADRs) — settled decisions, do not relitigate |

## Stack (summary)

TypeScript (strict) · Next.js 15 (App Router) on a custom Node server · Socket.IO · tRPC · PostgreSQL + Prisma · Redis (reserved for scale-out and rate limits) · Tailwind CSS · Vitest · self-hosted fonts. Production deploy: plain processes under systemd behind nginx on one Linux VM — no Docker (ADR 0001). Full rationale: `docs/architecture.md`.

## Local development

Prerequisites: Node.js 24 (see `.nvmrc`), pnpm 12 (`packageManager` in `package.json`), and local PostgreSQL + Redis running.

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

- The app listens on port **3001** (`PORT` env, default 3001; see `apps/web/server.mts` and `NEXT_PUBLIC_APP_URL` in `.env`); make sure nothing else uses it.
- Sign in / register at http://localhost:3001/login, then manage decks at `/decks`.
- Realtime smoke test against a running server: `SMOKE_URL=http://localhost:3001 node scripts/smoke-session.mjs`
- UI strings live in `packages/shared/src/i18n/locales/*.yaml` (one file per language); after editing them run `pnpm i18n:gen` and commit the regenerated `generated.ts` (`pnpm i18n:check` verifies freshness in CI)
- Live room state is in-memory, mirrored to Postgres on every transition (`recoverRooms()` on boot); Redis is reserved for scale-out and rate limits.

## Status

**MVP complete** (sprints 0–4 done, see `docs/roadmap.md`): all PRD §4 slide types live, 200-player load test passed, rate limiting, backups and deploy scripts in place, external-network audit clean. Current phase: MVP polish — the slide-type plugin architecture (ADR 0005) is in place so new slide types are pure additions. Remaining manual step before go-live: first deployment on a China VM per `docs/deployment.md`.
