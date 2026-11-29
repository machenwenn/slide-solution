# MainlandPortal Slide solution for events

**Live presentation & interaction platform** (AhaSlides/Kahoot category) designed from day one to run reliably **inside mainland China**, and built to be sold as a SaaS.

https://mainlandportal.com

- Host presents a deck of interactive slides (quiz, poll, word cloud, free text) on the big screen
- Participants join instantly from their phone: PIN or QR code, no account, no app install
- Everything (app, database, realtime, media, fonts) is self-hosted on a single server: no external CDN, no blocked third-party service

## Repository layout

```
AGENTS.md                  Context and rules for AI coding agents (start here)
CLAUDE.md                  Pointer for Claude Code
docs/PRD.md                Product requirements: scope, slides, scoring, roles
docs/architecture.md       Stack, data model, Socket.IO protocol, deployment
docs/decisions/            Architecture Decision Records (ADRs)
```

## Local development

Prerequisites: Node.js 24 (see `.nvmrc`), pnpm 12 (`packageManager` in `package.json`), and local PostgreSQL + Redis running.

```bash
cp .env.example .env          # then edit it: real DATABASE_URL credentials, SESSION_SECRET, NEXT_PUBLIC_APP_NAME
pnpm install --frozen-lockfile
pnpm db:generate              # Prisma client
pnpm db:migrate               # creates the "slide-solution" database if missing, applies prisma/migrations
pnpm typecheck && pnpm test
pnpm build                    # production build
pnpm --filter @slide-solution/web start   # serves http://localhost:3001
# or, for hot reload on the same port:
pnpm dev
pnpm db:studio                # web UI to inspect the database
```

- The app listens on port **3001** (see `apps/web/package.json` and `NEXT_PUBLIC_APP_URL` in `.env`); make sure nothing else uses it.
- Sign in / register at http://localhost:3001/login, then manage decks at `/decks`.
- Redis is not read by the code yet (reserved for realtime rooms and rate limits); keep it running for upcoming features.

## Status

MVP in-development. This repository currently contains the product and architecture brief that all development (human or AI-assisted) must follow.
