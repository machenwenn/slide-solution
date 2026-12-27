# Documentation map

Use this index to find the current contract, the operations runbook, or the
dated evidence for a decision. Canonical guides describe the repository now;
acceptance reports preserve what was executed at a specific SHA.

## Start here

- [Repository overview](../README.md): product summary, workspace layout, local setup, and current status.
- [Agent instructions](../AGENTS.md): engineering constraints, architecture rules, and verification commands.
- [Contributing guide](../CONTRIBUTING.md): branch, commit, pull-request, CI, release, and hotfix policy.
- [Design system](../DESIGN.md): visual language, accessibility, and answer-option labels.

## Product and architecture

| Guide | Current scope |
| --- | --- |
| [Product requirements](PRD.md) | Product scope, slide behavior, session rules, scoring, privacy, and success criteria. |
| [Architecture](architecture.md) | Stack, data model, realtime state, recovery, routes, and slide-plugin contracts. |
| [Content graphic integration](content-graphic-integration.md) | Structured graphic editing, media association, projection, history, activation, and rollback contracts. |
| [Input validation](input-validation.md) | Transport, identity, authoring, slide, and graphic-document bounds. |
| [Deck slide ordering](deck-ordering.md) | Transaction invariants, position writes, idempotency, and required real-PostgreSQL verification. |
| [Projector audio](projector-audio.md) | Playback state machine, timing, lifecycle, historical measurements, and physical-listening limits. |
| [Roadmap](roadmap.md) | Current platform status and remaining production, timing, and product work. |

Component-level contracts are maintained beside their code:

- [Graphic gesture overlay](../apps/web/src/components/content-graphic/gestures/README.md)
- [Content graphic renderer](../apps/web/src/components/content-graphic/render/README.md)
- [Image geometry](../packages/shared/src/image-geometry/README.md)

## CI and operations

| Guide | Current scope |
| --- | --- |
| [CI reliability](ci.md) | Path filtering, shard isolation, merged-report gates, deployment conditions, current verified counts, and remaining timing evidence. |
| [Deployment](deployment.md) | Plain-Linux-VM provisioning, systemd, nginx, migrations, backups, rollback, and post-deployment checks. |
| [Media storage](media-storage.md) | Ownership, retention, import bounds, authorization, quotas, derivatives, coordinated backup/restore, and control commands. |
| [Player bundle](player-bundle.md) | Measurement method, exact-base CI comparison, non-blocking warning thresholds, and cold-browser recipe. |

## Architecture decision records

| ADR | Status | Decision |
| --- | --- | --- |
| [0001 — Direct Node.js deployment](decisions/0001-no-docker-direct-node-deployment.md) | Accepted (MVP); Redis amendment 2026-12-26 | No Docker; systemd and nginx on a Linux VM. PostgreSQL is required; Redis is optional for shared rate limiting. |
| [0002 — Mainland China compliance](decisions/0002-china-gfw-compliance.md) | Accepted (2026-11-29) | Self-host runtime dependencies and make no external runtime requests. |
| [0003 — Presentation model](decisions/0003-presentation-model-not-quiz-model.md) | Accepted (2026-11-29) | Use ordered decks of mixed presentation slides rather than a quiz-only model. |
| [0004 — Server-authoritative state](decisions/0004-server-authoritative-game-state.md) | Accepted (2026-11-29) | Keep session transitions, timers, scoring, and authoritative state on the server. |
| [0005 — Slide-type plugins](decisions/0005-slide-type-plugin-architecture.md) | Accepted (MVP) | Define slide behavior through declarative shared contracts, generic server handling, and registered surfaces. |
| [0006 — Participant reconnect token](decisions/0006-anonymous-participant-reconnect-token.md) | Accepted (2026-12-15), updated (2026-12-26) | Use a rotating UUID reconnect token as the anonymous participant credential. |
| [0007 — Branch and deployment strategy](decisions/0007-branch-and-deployment-strategy.md) | Accepted (2026-12-26) | Define branch prefixes, `dev` integration, `main` releases, hotfixes, and exact-SHA CI revalidation. |

## Historical acceptance evidence

These reports are evidence snapshots, not current policy. Their test counts and
timings describe only the recorded SHAs and environments. Raw JSON measurements
and PNG captures remain beside the reports so the evidence is not rewritten or
deleted during consolidation. Current test totals and CI status live in
[CI reliability](ci.md).

| Report | Preserved evidence |
| --- | --- |
| [Document V1 and Undo/Redo reliability](acceptance/document-v1-history-reliability.md) | Contract adapters, lost-response recovery, idempotent replay, concurrency smoke, browser results, and two-sample performance observations. |
| [Integrated content graphics](acceptance/content-graphic-acceptance/VERIFICATION.md) | Early delivery SHAs, editor race, responsive correction, visual captures, restart proof, and classic/graphic scale measurements. |
| [Free content layout](acceptance/free-content-layout-acceptance.md) | Free geometry, duration removal, edge-to-edge projection, browser matrix, privacy, restart, and responsibility boundaries. |
| [Image picker and personal library](acceptance/image-picker-library-acceptance.md) | Private pagination, accessible dialog, animated GIF, cross-browser checks, memory samples, read-only behavior, and derivative restoration. |
| [Media storage verification](media-storage-verification.md) | Historical migration fixture, real PostgreSQL/filesystem smoke, authorization checks, and operations-owned activation limits. |
| [Media scale benchmark](media-scale-benchmark.md) | Five-repetition before/after measurements for grouped media reads, including mixed no-media results. |
| [Player bundle measurements](acceptance/player-bundle/report.md) | Versioned local Node 22 snapshots with exact SHAs, route bytes, comparison thresholds, and explicit cold-mobile limits. |
| [Graphic selection handles](acceptance/graphic-selection-handles-604073c.md) | Eight-handle geometry, off-plan browser proof, grid invalidation, bundle comparison, repeated editor sanity measurements, and explicit device limits. |
| [Graphic document contract](acceptance/graphic-document-contract-8f2bc1b.md) | Exclusive V1/V2 readers, JSON fixtures, conversion and compatibility proofs, closed write guards, and bundle comparison. |
| [Content rendering boundaries](acceptance/content-rendering-boundaries-85899ca.md) | Content-only reading/author isolation, AST import inventory, delayed-chunk browser proofs, 33 Chromium scenarios, and exact-base bundle measurements. |
| [Graphic V2 surface readers](acceptance/graphic-v2-surface-readers-470317e.md) | Four-surface V2 reading, accessible/paint orders, center rotation, read-only editor and thumbnails, 16:9/4:3 captures, and closed write/launch guards. |
| [Graphic V2 frozen media and history](acceptance/graphic-v2-media-history-afb7564.md) | Additive per-element relations, exact conversion Undo/Redo, grouped launch reads, session-scoped authorization, real PostgreSQL smoke, fresh Chromium, and exact-base bundle evidence. |
| [Graphic free objects](acceptance/graphic-free-objects-def1266.md) | Blank V2 composition, free-object insertion and ordering, exact history and media relations, localized limits, late-import protection, editor/projector captures, and exact-base bundle evidence. |
| [Graphic collective selection](acceptance/graphic-collective-selection.md) | Ordered local selection, positive-area marquees, bounded collective movement, block history, keyboard/mobile/IME acceptance, regressions, and exact-base bundle evidence. |

## Writing and naming rules

- Use semantic English for file names, branch names, commit subjects, code
  comments, test titles, and documentation. External lot or specification
  identifiers belong only in explicit specification metadata or traceability,
  never in implementation names.
- Keep current contracts in canonical guides. Move dated delivery narratives,
  exact-SHA test counts, raw measurements, and captures into acceptance evidence.
- State what was actually executed. Do not turn a workflow definition, local
  synthetic test, emulated device, or historical run into proof of current
  GitHub, production, physical-device, or performance behavior.
- Preserve measurement SHAs and raw artifacts. Use descriptive snapshot names
  such as `classic-base-57ae116` rather than opaque baseline or single-letter
  delivery labels.
- Run the documentation link and stale-reference checks after moving files;
  update both Markdown links and inline path references.
