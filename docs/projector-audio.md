# Projector audio

## Scope

The projector soundtrack is isolated to the projector surface. Host and player surfaces remain silent. Every resource is served from the application origin; no external media service, ZIP, or demonstration MP3 is used.

| File | Decoded duration | Use |
|---|---:|---|
| `lobby.wav` | 17.142857 s | Lobby loop |
| `slide.wav` | 15.000000 s | Timed-answer loop above five seconds remaining |
| `countdown-5s.wav` | 5.000000 s | One-shot countdown, started at the server-derived offset |
| `reveal.wav` | 3.200000 s | One-shot reveal jingle |
| `leaderboard.wav` | 18.461542 s | Intermediate and final leaderboard loop |

All five files decode as uncompressed stereo PCM, 16-bit, 44.1 kHz. The nginx configuration marks `/media/`, not `/audio/`, as immutable, so the original filenames are retained. Deployment verification must still confirm that previously cached audio is revalidated.

## Playback rules

| Server-confirmed state | Projector audio |
|---|---|
| Lobby | `lobby.wav`, looping |
| Intermediate leaderboard in `show`, or final `leaderboard` phase | `leaderboard.wav`, looping |
| Answerable slide in `show`, more than 5000 ms remaining | `slide.wav`, looping |
| Answerable slide in `show`, 0–5000 ms remaining | Stop the slide loop and play `countdown-5s.wav` once at `(5000 - remainingMs) / 1000` seconds |
| Deadline reached, with or without a subsequent `locked` message | Immediate silence; no business transition is emitted by the client |
| `locked` | Absolute silence and cancellation of pending playback |
| `reveal` | `reveal.wav` once, then silence |
| Content, spinner, unknown, untimed, or otherwise unreliable slide | Silence |
| Ended, disconnected, page exit, or unmount | Stop and detach audio resources |

Answerable slide types come from their shared definition's `answerPolicy`. A missing or unreliable deadline defaults to silence. Participant counts never control audio; only the server phase and its timestamps do.

## Timing and lifecycle

The projector uses one countdown reference for audio, the time bar, and the displayed number:

```text
remainingMs = phaseEndsAt - serverNow - elapsedLocalTimeSinceReception
```

The reference is recalculated when the session, slide, phase, deadline, or `serverNow` changes. Milliseconds are kept unrounded for audio; only the displayed number is rounded up to seconds. Local wake-ups occur at the countdown threshold and deadline, with additional reevaluation on focus, page show, and return to a visible tab.

The audio controller preloads the countdown, reuses that source for the transition, and recalculates its offset when metadata or `play()` resolves late. Repeated state updates do not restart a track. Drift correction is limited to differences greater than 250 ms. Each occurrence is isolated so a stale promise cannot pause or restart the next source.

A socket disconnect silences playback. A fresh viewer snapshot is required before audio resumes. Started one-shot occurrences are remembered across that silence so a reconnect or later pointer/keyboard interaction cannot replay them. A new question or reveal has a new occurrence identity. Autoplay rejection is retried only after an allowed interaction and only while the occurrence is still valid.

Cleanup calls `pause()` and removes the `src` attribute. It deliberately does not call `load()` immediately: Chromium cancels the resulting `pause` event when `load()` follows synchronously.

## Verification

### Automated checks — historical implementation snapshot

At the recorded implementation SHA:

- `pnpm test` — 232 unit tests passed, including phase boundaries, 5001/5000/4999/2300/1/0/−1 ms, late metadata and play promises, autoplay retry, drift, successive questions, reconnect silence, and cleanup.
- `pnpm typecheck` — passed.
- `pnpm lint` — passed.
- `pnpm build` — passed.
- All five production URLs returned HTTP 200 with `audio/wav` from a loopback production server.
- `E2E_BASE_URL=http://127.0.0.1:3001 E2E_NO_WEBSERVER=1 pnpm exec playwright test e2e/projection/projector-audio.spec.ts --project=chromium` — 5 tests passed against the production build.
- `E2E_BASE_URL=http://127.0.0.1:3001 E2E_NO_WEBSERVER=1 pnpm e2e` — all 102 Playwright tests passed against the production build, including mobile and visual suites.

These counts are historical, not current totals; see [CI reliability](ci.md) for the current baseline.

The Playwright scenarios observe actual `HTMLMediaElement` `playing`, `pause`, and `ended` events, currentTime, and source. They cover autoplay rejection and unlock, slide-to-countdown transition, expiry, early lock before and during countdown, disconnected participants, late projector opening, one-shot reveal, intermediate and final leaderboards, content silence, session end, and silence on host/player surfaces.

### Local timing evidence

One production-build run using Playwright 1.66.0, headless Chromium, and loopback PostgreSQL/Redis recorded:

- Countdown transition: 939.0 ms after the slide started for a six-second question; estimated position error: 2.0 ms.
- Stop after the answer that triggered `locked`: 52.6 ms, including network latency.
- Late projector opening: countdown resumed at 2.214 s in the WAV.

These are measurements from one environment, not a guarantee for every browser or venue network. The indicative 150 ms foreground target was met in this run. Playwright annotations preserve the measurements with the test results.

## Remaining limits

- No human loudspeaker listening test was performed in the sandbox. Loop seams, perceived loudness, the five countdown signals, and audible clicks still require an on-site listening pass.
- Autoplay rejection is simulated deterministically in Playwright; a physical browser and a real venue autoplay policy remain part of the on-site recipe.
- No physical projector or production nginx cache was available. Final deployment checks must confirm audible output and replacement of previously cached files.
