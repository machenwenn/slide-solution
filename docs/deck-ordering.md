# Deck slide ordering

## Transaction invariants

Every add, move, delete and restore operation keeps its existing operation-key
idempotency contract. Before reading or changing the structure, the transaction
locks the deck row with `SELECT ... FOR UPDATE`, re-reads `ownerId` and
`structureVersion`, and increments the expected version in the same business
transaction. A stale version or a missing target rolls back every write,
including the operation-key claim and the version increment.

Order calculations are pure functions over stable slide IDs. They reject
duplicate IDs and verify that the final permutation matches the deck membership.
`SessionSlide` rows are never updated by deck authoring operations, so launched
sessions retain their frozen order, content, notes and media links.

Position writes use two phases. Temporary positions are lower than every current
position and therefore cannot collide with either the current rows or the final
nonnegative positions. Only rows whose position actually changes are updated;
the second phase assigns the final contiguous positions from zero. The unique
constraint on `(deckId, position)` is checked after every update in the
transactional tests.

## Position-write budget

These counts cover slide position updates only, not the deck version write,
operation registry, reads or creates.

| Operation | Position updates |
| --- | ---: |
| No-op move | 0 |
| Adjacent move | 4 (two rows, two phases) |
| Move or restore changing all `n` rows | `2n` |

The router characterization test moves one slide by one position on a
1,000-slide deck and observes four position updates. A following no-op performs
zero additional position updates while preserving the existing structure-version
contract.

## Verification

```bash
pnpm --filter @slide-solution/web exec vitest run \
  src/server/deck-order.test.ts src/server/routers/decks.test.ts
pnpm typecheck
pnpm lint
pnpm test
NEXT_TELEMETRY_DISABLED=1 pnpm build
```

The fake transactional store checks replay, rollback, ownership/version
conflicts, unique-position collisions, notes, media and frozen session copies.
Before deployment, also run the add/move/delete/restore recipes on real
PostgreSQL with at least two connections, including two tabs using the same
version and an injected failure between the two position phases.
