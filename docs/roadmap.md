# Roadmap

Status: **MVP**. Scope: `docs/PRD.md` · design: `DESIGN.md` · architecture: `docs/architecture.md` · deploy: `docs/deployment.md`.

## Done on `dev`

- Live platform: host auth, deck editor, all 11 slide types including the automatic leaderboard, Socket.IO engine (rooms by session ID, host control loop, server-authoritative scoring, reconnect recovery, live reactions, CSV export), 4-language i18n, fully self-hosted (zero external runtime calls, audited).
- Reliability and hardening: durable scoring and timing recovery, authenticated rejoin, private media with owner quotas, exact-session historical exports, atomic deck ordering, bounded inputs and recoverable draft history.
- Presentation navigation: selected-slide launch, previous/next/frozen-ID jumps, private thumbnail rail, keyboard and touch controls, revised idempotent commands, durable read-only review, and multi-screen reconciliation.
- CI gates: supply-chain-checked install, i18n parity, typecheck, lint, unit tests, integration smokes, three isolated E2E shards with a merged-report gate, single- and multi-session load tests, external-call audit, and exact-base player-bundle reports.
- Current verification: `dev` at `265cdae` passed [CI run 51948868053](https://github.com/machenwenn/slide-solution/actions/runs/51948868053), including 172 E2E tests distributed 58/57/57.

## Next

- First production release on a China VM (`docs/deployment.md`).
- Rehearsal with an isolated simulated participant, single-screen stage controls, fullscreen preference, and PDF import with static visual fidelity.
- Compare ten similar CI runs before claiming a parallel-E2E speedup: median wall time, slowest shard, billed minutes, flake rate and total test count (`docs/ci.md`).
- New slide types via the plugin path (ADR 0005) as product asks; Redis-backed room store for multi-instance scale-out.
