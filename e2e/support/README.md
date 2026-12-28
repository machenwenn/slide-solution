# E2E Support — Helper conventions

## waitForSlideSaved

Use `waitForSlideSaved(host, slideId?)` from `test-utils.ts` to wait for the
debounced autosave after a field edit. Always arm the wait BEFORE the gesture:

```ts
const saved = waitForSlideSaved(host, slideId);
await input.fill("new value");
await saved;
```

When `slideId` is provided, only responses whose batched tRPC request targets
that slide resolve the wait. A response for another slide or for speaker notes
never resolves it.

Do NOT define local `waitForSave` copies in spec files.

## waitForTimeout policy

`waitForTimeout` is accepted in three cases; anything else must use an
event-based wait (`waitForResponse`, `expect.poll`, locator assertions):

1. **No-write assertions.** After an interaction that must produce zero
   writes, the test waits out the autosave debounce, then asserts
   `expect(writes).toEqual([])` and compares the persisted revision. An
   immediate zero-write assertion is insufficient — the debounced mutation
   may not have fired yet. The delay must exceed the debounce window.

2. **Time-is-the-subject tests.** Countdown chronos, projector audio
   synchronization, GIF animation frame timing, and touch-sensor activation
   delays (e.g. hold > 120ms to activate drag). Real time is the behavior
   under test; fake clocks cannot reproduce socket/timer integration.

3. **Animation/transition settling.** CSS transitions and animation frames
   that have no observable event to await.

Each remaining `waitForTimeout` must have a comment stating which case applies.
