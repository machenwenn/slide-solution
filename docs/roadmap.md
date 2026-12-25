# Roadmap

Status: **MVP**. Scope: `docs/PRD.md` · design: `DESIGN.md` · architecture: `docs/architecture.md` · deploy: `docs/deployment.md`.

## Done on `dev`

- Live platform: host auth, deck editor, all 11 slide types, Socket.IO engine (rooms by session ID, host control loop, server-authoritative scoring, reconnect recovery, live reactions, CSV export), 4-language i18n, fully self-hosted (zero external runtime calls, audited).
- CI gates: supply-chain-checked install, i18n parity, typecheck, unit tests, e2e (auth, session lifecycle, every question type incl. real touch drag&drop on Android/iOS profiles), 200-player load test, external-call audit.
- Post-MVP audit fixes: reveal/lock correctness for every player view, responsive add-slide dialog, reactive language switching, translated slide-type catalogue, adaptive option palette (light workspace / dark stage).

## Next

- First production deploy on a China VM (`docs/deployment.md`).
- New slide types via the plugin path (ADR 0005) as product asks; Redis-backed room store for multi-instance scale-out.
