## Player bundle report

Built SHA: `470317ea2aff64ed132102353248554b0253eba4`
Node: v22.24.0; Next.js: 15.5.29; generated: 2026-12-26T18:56:49.620Z

Initial JavaScript is the deduplicated union of `/layout` and each route's manifest entries. CSS and dynamic imports are excluded.

| Route | Files | Raw | Gzip | Brotli |
| --- | ---: | ---: | ---: | ---: |
| /play | 12 | 1014913 B (991.1 KiB) | 300232 B (293.2 KiB) | 259532 B (253.4 KiB) |
| /s/[pin] | 13 | 1037892 B (1013.6 KiB) | 307954 B (300.7 KiB) | 266435 B (260.2 KiB) |
| /host/[pin] | 13 | 1027348 B (1003.3 KiB) | 304334 B (297.2 KiB) | 263131 B (257.0 KiB) |
| /presentations/[id] | 12 | 1065330 B (1040.4 KiB) | 311675 B (304.4 KiB) | 268869 B (262.6 KiB) |

### Base comparison

Base SHA: `c5dc3626cbfbc1d0c5369e4601412533e7ccb9c2`

| Route | Raw delta | Gzip delta | Brotli delta |
| --- | ---: | ---: | ---: |
| /play | +405 B / 0.04% | +143 B / 0.05% | +157 B / 0.06% |
| /s/[pin] | +405 B / 0.04% | +144 B / 0.05% | +160 B / 0.06% |
| /host/[pin] | +405 B / 0.04% | +144 B / 0.05% | +152 B / 0.06% |
| /presentations/[id] | +403 B / 0.04% | +142 B / 0.05% | +152 B / 0.06% |

No byte-size threshold is a release gate. Investigate material increases and preserve mobile join performance.
