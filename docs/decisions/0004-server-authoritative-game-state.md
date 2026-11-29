# ADR 0004 — Server-authoritative realtime game state

## Status
Accepted (2026-11-29)

## Context
Live quizzes fail publicly through desync: scores computed client-side, timers started on player phones, answers accepted after reveal. These bugs destroy trust in an event setting.

## Decision
The server is the single source of truth for session state. Host and players emit intents only; the server validates, transitions a small state machine (lobby → show → reveal → results → next | podium), and broadcasts state or diffs. Timers run server-side; players render countdowns from broadcast timestamps. Scoring is a pure function in shared code, executed server-side at reveal.

## Consequences
- Cheating and desync become structurally difficult.
- Clients are simple renderers; reconnect is a full snapshot, never guesswork.
- Every rule (late answers, duplicates, one-answer-per-slide) lives in one place, unit-testable.
