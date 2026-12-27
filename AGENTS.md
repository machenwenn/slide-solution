# AGENTS.md

Context and rules for AI coding agents working on MainlandPortal slide solution. Read this file fully before making any change. When a task touches product scope, read `docs/PRD.md` first; when it touches data, realtime or deployment, read `docs/architecture.md` first; the current priorities live in `docs/roadmap.md` — follow them unless the task says otherwise. Decisions marked in `docs/decisions/` are settled: do not relitigate them in code. These rules apply to all code, human or AI-written.

## Mission (3 lines)

A live interaction platform (AhaSlides category): a host presents mixed interactive slides, participants answer from their phones. Must be operated and implemented to work inside mainland China. Intended to become a commercial SaaS; code quality and multi-tenant readiness matter from day one.

## Non-negotiable constraints

1. **China-ready (Great Firewall compliance).** No dependency on any service blocked or unreliable in mainland China. Explicitly banned anywhere in the stack, including transitive runtime calls: Google Fonts / fonts.googleapis.com / gstatic, Firebase, reCAPTCHA, Supabase/AWS/Firebase hosted services, Vercel/Cloudflare CDNs, cdnjs/jsdelivr/unpkg at *runtime*, Sentry, Google Analytics, any external SaaS SDK. All fonts, scripts, images and media must be served from our own origin.
2. **No Docker.** Deployment target is a plain Linux VM: Node.js processes under systemd, nginx reverse proxy and native PostgreSQL, with optional Redis for shared rate limiting (settled in `docs/decisions/0001-no-docker-direct-node-deployment.md`). Never introduce Docker, docker-compose, or container-only deployment assumptions.
3. **Server-authoritative game state.** The server is the only oracle: it advances slides, collects answers, computes scores, and broadcasts state. Clients (host screen, projector, player phones) render state and emit intents only. Never implement scoring, timing or state transitions client-side.
4. **English only in code.** All code, comments, commits, docs and hardcoded UI copy are in English. Locales are data, never hardcoded strings: one YAML file per language in `packages/shared/src/i18n/locales/*.yaml` (currently `en`, `fr`, `de` and `zh-CN`), compiled to `generated.ts` by `pnpm i18n:gen` (the `yaml` parser is a devDependency, never shipped to the browser). After editing a locale file, run `pnpm i18n:gen` and commit the result — CI enforces freshness with `pnpm i18n:check`, and key/placeholder parity across locales is enforced by the generator, the types and unit tests. To add a language: add `xx.yaml` + its label in `apps/web/src/components/locale-switcher.tsx` + run `pnpm i18n:gen`.

## Stack (settled)

- **Language:** TypeScript everywhere, `strict` mode, no `any` unless justified in a comment.
- **Frontend:** Next.js (App Router) only — one app (`apps/web`) hosting host console, player, API routes and the Socket.IO server (settled in `docs/architecture.md`); Tailwind CSS; self-hosted fonts (woff2 files in `public/fonts/`, loaded via CSS, never a remote stylesheet).
- **Realtime:** Socket.IO (server + clients), rooms keyed by `GameSession.id`; a PIN resolves only the open session on entry. Redis adapter for horizontal scale later.
- **API:** tRPC, colocated in the Next.js app — one choice, used consistently (settled in `docs/architecture.md`).
- **Database:** PostgreSQL via Prisma. Migrations are files, reviewed like code.
- **Cache / rate limits:** Redis when configured, with an in-memory fallback; live rooms stay in memory and are mirrored to PostgreSQL.
- **Media:** stored on local disk (or Alibaba Cloud OSS later), served by our own origin behind nginx.

## Conventions

- Monorepo with pnpm workspaces: `apps/web` (the single Next.js app: host console, player, API routes, tRPC, Socket.IO server — one deployable), `packages/shared` (types, Socket.IO event contracts, scoring utils — shared between client and server, no server-only logic here), `packages/ui` (shared React components).
- Socket.IO event names and payloads are typed once in `packages/shared` and imported by both sides. Changing an event = updating the shared contract first.
- Commits: Conventional Commits (`feat:`, `fix:`, `chore:`...). Keep them small.
- Branches: use only `feat/`, `fix/`, `hotfix/`, `docs/`, `refactor/`, `perf/`, `test/`, `ci/`, `chore/` or `build/`, as defined in [ADR 0007](docs/decisions/0007-branch-and-deployment-strategy.md#branch-prefixes). Use one primary prefix, normally matching the commit type. Do not invent a prefix; if none fits, stop and ask. Start from the latest `dev`, except for the documented release and hotfix workflows.
- Naming: follow the [semantic naming convention](docs/naming.md) for files, branches, commits, comments, test titles, documentation and artifacts. External specification identifiers stay in designated traceability metadata. CI checks every new occurrence.
- Pull requests: follow [CONTRIBUTING](CONTRIBUTING.md#ci-requirements). After retargeting or advancing the base, revalidate CI on the exact head SHA and current base before merging; an earlier green run is not sufficient.
- Tests: Vitest for units and Playwright for E2E. Every scoring rule and state transition must have unit tests. CI runs three isolated E2E shards and requires a verified merged report; see `docs/ci.md`.
- Do not add a dependency without checking: (a) it works fully offline/self-hosted, (b) it does not phone home (telemetry off or removed), (c) its license is MIT/Apache-2.0/BSD-compatible.

## Test evidence and generated artifacts

- Keep automated tests, reproducible fixtures, reviewed visual regression baselines and essential performance references under version control.
- Write generated reports, logs, traces, screenshots, recordings and raw benchmark outputs to ignored artifact directories. Upload required evidence through CI with explicit retention.
- Summarize verification in the pull request. Include the tested commit, commands, results, limitations and relevant workflow links.
- Update the canonical guides when behavior changes. Do not create a new tracked acceptance report for each feature, commit or development task.
- Document any exceptional tracked evidence with its consumer, purpose and removal condition in `scripts/generated-artifacts.config.json`. Never include credentials or private user data.
- Run `node scripts/check-generated-artifacts.mjs --base origin/dev --head HEAD` before opening a PR. The guard checks the cumulative diff, not only the latest commit.

## Patterns to respect

- **UI/design:** read `DESIGN.md` (repo root) before touching any screen or component; all visual work must follow its tokens, components and per-environment rules.
- **Game loop:** see `docs/architecture.md` §Realtime protocol before touching anything in the game engine.
- **Reconnection:** players reconnecting mid-question must recover their score and current slide from the server on `player:rejoin`. Test this path.
- **Scoring:** quiz score = correctness + speed bonus, computed server-side only; algorithm in `packages/shared` as a pure function, so it is testable and identical everywhere.
- **Slide model:** slides are polymorphic (quiz / poll / word cloud / open text / content / spinner wheel — authoritative list in `docs/PRD.md` §4). Slide types are three-layer plugins (ADR 0005, `docs/architecture.md` §5): a declarative definition in `packages/shared/src/slides/<type>.ts`, a server handler in `apps/web/src/server/realtime/slide-handlers/<type>.ts`, and UI components in `apps/web/src/components/slides/<type>.tsx` — each registered in its `index.ts`. Adding a type never touches the game engine, the socket contract or the pages.

## Do / Don't

- DO track the player's initial JavaScript on production builds. Compare compressed bytes against the target branch, investigate material increases and preserve mobile join performance. The previous 200 kB figure was illustrative and is not a release gate.
- DO use QR codes generated client-side with a bundled library (e.g. `qrcode.react`), never an external API.
- DON'T store secrets in code; use environment variables with a `.env.example`.
- DON'T introduce any "quick" external service (auth, maps, fonts, analytics) without flagging it first: in this project, external = broken in China.
- DON'T implement payments or multi-tenant billing yet (PRD later phase), but DON'T design schemas that make them impossible.

## Agent instruction files

`AGENTS.md` is the single source of truth for AI-agent rules in this repo. `CLAUDE.md` exists only as a pointer for Claude Code: do not duplicate rules into it, and do not create other agent instruction files (`.cursorrules`, `GEMINI.md`, ...) without an explicit request.

## When a task seems to conflict with this file

Stop, explain the conflict, propose options. Never silently break a constraint.
