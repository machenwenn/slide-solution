# ADR 0005 — Slide types as a three-layer plugin architecture

## Status
Accepted (MVP polish, after sprint 4)

## Context
ADR 0003 requires slide types to be plugin-like from day one so the deck model can grow beyond the MVP set (quiz, poll, word cloud, open text, content, spinner). The first implementation had the right idea (`slideDefinitions` in `packages/shared`) but the game engine still contained per-type branches: an if/else chain in `emitResults`, hardcoded answer policies, spinner/highlight handlers wired as dedicated socket events, per-type fields in the room store, and per-type JSX blocks in four pages. Adding a slide type therefore touched the engine, the socket contract and every screen — the opposite of the goal, and a stated promise of `docs/architecture.md` §5 that the code did not keep.

## Decision
Slide types are plugins in three layers, with fully generic engine, socket contract and screens:

1. **Declarative contract** in `packages/shared/src/slides/<type>.ts` (registered in `slides/index.ts`): Zod schemas for authoring data and player payloads, a pure `aggregate` reducer, editor `defaultData`, behavioral flags (`answerPolicy`, `liveResults`, `revealOnAdvance`), and an optional `mask(data, phase)` for what clients may see.
2. **Server runtime handler** in `apps/web/src/server/realtime/slide-handlers/<type>.ts` (registered in its `index.ts`): `buildResults` (aggregate + extras + side effects such as quiz scoring) and optional `hostActions`. The engine delegates to `getSlideHandler(slide.type)` and never branches on type.
3. **UI components** in `apps/web/src/components/slides/<type>.tsx` (registered in its `index.tsx`): `editor`, `projector`, `player`, `host`. The four pages dispatch through `getSlideComponents(slide.type)` and contain no per-type code.

The socket contract is slide-type agnostic: type-specific host actions travel as generic `host:action { action, payload }` events dispatched to the current slide's handler; type-specific server events travel as `slide:event { slideId, name, data }`; per-slide transient state lives in a generic `slideState` bag on the room, reset on slide change and broadcast via `state` / `state_diff`.

## Consequences
- Adding a slide type = three new modules + three registry entries + tests. `engine.ts`, `socket.ts`, `session-machine.ts` and the pages are never modified.
- Server-authoritative rules (ADR 0004) stay centralized: the engine enforces phase/slide checks and the declarative flags; only the type's handler knows its specifics.
- The closed `SlideAggregate` union and `SLIDE_TYPES` list remain the single source of truth in `packages/shared`; unknown types are rejected at room load by `parseSlideData`.
- Slight indirection cost: a behavior is found via a registry lookup instead of an inline branch — acceptable, and it keeps the engine small and testable.
