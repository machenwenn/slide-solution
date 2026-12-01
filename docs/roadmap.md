# Roadmap — development plan (4 sprints)

Execution order for the MVP. This is a living guiding thread, not a fixed contract: re-estimate and re-prioritize at each sprint boundary. Scope is defined by `docs/PRD.md`, success criteria by `docs/PRD.md` §9, technical design by `docs/architecture.md`. If a task conflicts with this plan, stop and propose options (see `AGENTS.md`).

Status on `dev`:

1. **Sprint 0–1 — done.** Monorepo scaffold, auth (host accounts), deck editor with quiz + content slides, DB schema, `packages/shared` contracts. Wireframe-quality UI.
2. **Sprint 2 — done.** Session engine: rooms, lobby, host control loop, quiz slide live with scoring and leaderboard, player join by PIN, reconnect recovery.
3. **Sprint 3 — done.** All MVP slide types (quiz, content, poll, word cloud, open text, spinner wheel), podium, CSV export, QR join, mobile polish, i18n-ready string layer.
4. **Sprint 4 — done (MVP).** Load test 200 players PASSED (join p95 ~2.2s, answer p95 ~0.8s), rate limiting (Redis + memory fallback), backups (`scripts/backup.sh` + cron), deploy scripts (`scripts/deploy.sh`, systemd, nginx, `docs/deployment.md`), external-network audit PASSED (zero runtime calls outside origin). Remaining manual step: first live deployment on a China VM per `docs/deployment.md`.

**MVP complete — current phase: MVP polish.** The sprint iteration is finished; work now is refinement, not new scope:

- **Slide-type plugin architecture (done, ADR 0005).** Slide types are three-layer plugins (shared declarative definition + server handler + UI component set); the engine, socket contract and pages are generic. Adding a slide type touches only `packages/shared/src/slides/`, `apps/web/src/server/realtime/slide-handlers/`, `apps/web/src/components/slides/` — never the engine or the pages. See `docs/architecture.md` §5 checklist.
- **CI (done).** `.github/workflows/ci.yml`: frozen-lockfile install, Prisma validate/format, `i18n:check`, typecheck, unit tests, external-call audit, production build — plus an integration job (Postgres + Redis services) that applies migrations, checks migration/schema drift, boots the server and runs the realtime smoke test. The 200-player load test and the live egress audit stay manual on the production VM (`docs/deployment.md` §6).
- Next candidates when product asks for them: more slide types (the plugin path is now cheap), Playwright E2E happy path, Redis-backed room store for multi-instance scale-out.

The realtime engine was the highest technical risk and is now in place; keep it under test from here on (target: 200 concurrent participants, `docs/PRD.md` §9).
