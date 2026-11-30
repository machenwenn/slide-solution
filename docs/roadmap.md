# Roadmap — development plan (4 sprints)

Execution order for the MVP. This is a living guiding thread, not a fixed contract: re-estimate and re-prioritize at each sprint boundary. Scope is defined by `docs/PRD.md`, success criteria by `docs/PRD.md` §9, technical design by `docs/architecture.md`. If a task conflicts with this plan, stop and propose options (see `AGENTS.md`).

Status on `dev`:

1. **Sprint 0–1 — done.** Monorepo scaffold, auth (host accounts), deck editor with quiz + content slides, DB schema, `packages/shared` contracts. Wireframe-quality UI.
2. **Sprint 2 — done.** Session engine: rooms, lobby, host control loop, quiz slide live with scoring and leaderboard, player join by PIN, reconnect recovery.
3. **Sprint 3 — next.** Remaining slide types (poll, word cloud, open text), podium, CSV export, QR join, mobile polish, i18n-ready string layer.
4. **Sprint 4 — planned.** Hardening: load test (200 players), rate limiting, backups, deploy scripts, external-network audit (zero calls outside origin), first deployment on a China VM.

The realtime engine was the highest technical risk and is now in place; keep it under test from here on (target: 200 concurrent participants, `docs/PRD.md` §9).
