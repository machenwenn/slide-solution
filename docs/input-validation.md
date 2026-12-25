# Input validation inventory

All boundaries reject before mutation. Transport limits run before Zod or other structural transformation; business limits then run before deck, session, media, scoring or graphic writes. Existing valid documents keep their current formats, defaults, unions and Unicode behavior.

## Transport boundaries

| Boundary | Server bound | Enforcement |
| --- | --- | --- |
| Socket.IO events | 65,536 bytes per message | `maxHttpBufferSize` before event handlers and payload schemas |
| tRPC HTTP bodies | 65,536 bytes, including chunked bodies | Streamed read before `fetchRequestHandler`; declared length is only an early check |
| tRPC URLs | 8,192 characters | Rejected before body handling |
| Media multipart | 10 MiB file + 1 MiB envelope | Streamed byte counter, file/field/part/header bounds and exact nginx `/api/media` body limit |

## Identity, accounts and authoring

| Input | Bound |
| --- | --- |
| Deck, slide, session, participant, asset and answer IDs | 1–128 characters; asset IDs still reject URLs, paths and inline data |
| Reconnect tokens | 1–200 characters |
| Structural idempotency keys | 1–128 characters |
| PIN | Exactly 6 ASCII digits |
| Historical session reads and exports | `sessionId` 1–128 plus authenticated `hostId`; no PIN fallback |
| Email / password | Email max 255; password 8–128 (current password 1–128) |
| Account display name | Max 40; participant display name 1–30 after trimming |
| Deck title | 1–50 after trimming |
| Speaker notes | Max 4,000 Unicode code points; whitespace-only normalization is unchanged |
| Entity versions | Finite integers >= 0 |
| Slide positions | Integers 0–999 |
| Presentation slide order, records, delete/restore collections and launch version map | Max 1,000 entries; existing identity and concordance checks remain |
| Slide timers | Existing type-specific rules, normally integers 5–300 seconds or null |

## Slide data and player payloads

| Slide type | Authoring bound | Player/action bound |
| --- | --- | --- |
| Pick answer | 2–4 options, each 1–200; question 1–500; correct indexes max 4 | 1–4 selected indexes |
| Poll | 2–8 options, each 1–200; question 1–500 | One non-negative integer index |
| True/false | Question 1–500 | Existing boolean literal |
| Short answer | 1–20 accepted answers, each 1–100; question 1–500 | Text 1–100 |
| Correct order | 2–10 statements, each 1–200; question 1–500 | Max 10 indexes; duplicate and permutation checks remain |
| Match pairs | 2–10 pairs; prompt and answer 1–200; question 1–500 | 1–10 indexes; range and uniqueness checks remain |
| Word cloud | Prompt 1–200 | 1–3 words, each 1–30 |
| Open text | Prompt 1–500 | Text 1–280; highlight answer ID max 128 |
| Content | Title max 200; body max 5,000 | No player payload |
| Spinner | Title max 200 | No player payload; spin-remove participant ID max 128 |
| Leaderboard | Title max 200 | No player payload |

Numbers use integer and range checks where required; graphic geometry uses finite numbers and its existing coordinate/dimension ceilings. Host action names remain limited to 50 characters.

## Graphic documents

| Input | Bound |
| --- | --- |
| Elements and `elementOrder` | Max 32, with key/order concordance |
| Paragraphs per text element | Max 200 |
| Segments per paragraph | Max 500 |
| Segment text | Max 5,000; element-level title/text totals remain 200/5,000 |
| Image alt text | Max 500 |
| Future graphic JSON | Max depth 16, max 1,000 nodes and max 5,000 code points per string, checked iteratively before recursive Zod parsing |
| Colors, geometry and presets | Existing strict schemas, finite numbers, ranges and concordance checks |

## Verification

`packages/shared/src/input-limits.test.ts` covers exact/overflow IDs and collections, response arrays, deep and wide graphic JSON, and Chinese text at the code-point boundary. `apps/web/src/server/http-input.test.ts` covers exact/overflow chunked tRPC bodies, invalid lengths and long URLs. Existing document, slide, graphic, router and realtime suites cover backward compatibility and rejection without partial writes. `apps/web/src/server/routers/sessions.test.ts` covers two same-PIN exports, deleted decks and third-party hosts; `apps/web/src/server/active-session.test.ts` covers exact-ID resolution; `packages/shared/src/csv.test.ts` covers formula variants, controls, Unicode and numeric cells.

## Zod advisory and compatibility

The initial lockfile resolved Zod 3.25.76. [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) affects every version below 4.6.6 and has no patched v3 release, so the major upgrade is required rather than optional. The manifests now use `^4.6.7` and the lockfile resolves 4.6.7; the old audit exception is removed. `pnpm audit --prod --registry=https://registry.npmjs.org` changed from one reviewed high-severity finding to `No known vulnerabilities found`.

`packages/shared/src/zod-v4.test.ts` verifies structured errors, legacy and multi-correct unions, defaults, nullable conversions and Unicode documents. The v4 type changes are limited to schema generics and the now-explicit record key schema; runtime formats and transformation behavior remain covered by the existing suites.
