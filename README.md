# MainlandPortal Slide solution for events

**Live presentation & interaction platform** (AhaSlides/Kahoot category) designed from day one to run reliably **inside mainland China**, and built to be sold as a SaaS.

https://mainlandportal.com

- Host presents a deck of interactive slides on the big screen; participants join instantly from their phone: PIN or QR code, no account, no app install
- Implemented today: host auth, deck editor (quiz + content slides), live sessions over Socket.IO with PIN join, host control loop, server-authoritative quiz scoring and reconnect recovery
- Roadmap: see `docs/roadmap.md` — sprint 3 next (poll, word cloud, open text, spinner wheel slides, podium, CSV export)
- Everything (app, database, realtime, media, fonts) is self-hosted on a single server: no external CDN, no blocked third-party service

## Repository layout

pnpm workspaces monorepo (rationale in `docs/architecture.md` §2):

```
apps/web/                        @slide-solution/web — the single deployable (Next.js 15, App Router)
  server.mts                     custom server: Next.js HTTP + Socket.IO on the same port (3001)
  src/app/                       pages: /login, /decks, /decks/[id], /host/[pin], /play, /s/[pin] (projector), /api/trpc
  src/server/                    tRPC routers (auth, decks, sessions), Prisma client, signed session cookie
  src/server/realtime/           Socket.IO server: rooms by PIN, engine, host/player handlers, crash recovery
  src/lib/, src/components/      client socket + tRPC setup, shared buttons
packages/shared/                 @slide-solution/shared — Socket.IO event contracts, slide type definitions
                                 (Zod), session state machine, pure quiz scoring/reveal, unit-tested
packages/ui/                     @slide-solution/ui — shared React components
prisma/                          schema.prisma + migrations (reviewed like code)
scripts/                         smoke-session.mjs (realtime E2E smoke test), rename.mjs
docs/                            PRD, architecture, ADRs — see documentation map below
AGENTS.md / CLAUDE.md            context and rules for AI coding agents (start here)
```

Root config: `package.json` (workspace scripts: `dev`, `build`, `test`, `typecheck`, `db:*`), `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.base.json`, `.nvmrc` (Node 24), `.npmrc` (npmmirror registry for China builds), `.env.example`.

## Documentation map

| File | Role |
|---|---|
| `AGENTS.md` | Context, non-negotiable constraints and conventions for AI agents — read this first |
| `CLAUDE.md` | Pointer to `AGENTS.md` for Claude Code |
| `docs/PRD.md` | Product requirements: scope, slide types, scoring, roles — source of truth for scope |
| `docs/architecture.md` | Stack, monorepo layout, data model, Socket.IO protocol, deployment |
| `docs/roadmap.md` | Sprint plan / execution order — living document, re-estimated each sprint |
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
- Live room state is in-memory, mirrored to Postgres on every transition (`recoverRooms()` on boot); Redis is reserved for scale-out and rate limits.

## Status

MVP in development. `docs/` holds the product and architecture brief that all development (human or AI-assisted) must follow; sprint plan in `docs/roadmap.md` (sprints 0–2 done, sprint 3 next).
