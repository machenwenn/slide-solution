## Player bundle report

Built SHA: `afb7564836b11b3e80b4d21ce46104dfe290b326`
Node: v22.24.0; Next.js: 15.5.29; generated: 2026-12-26T20:08:35.334Z

Initial JavaScript is the deduplicated union of `/layout` and each route's manifest entries. CSS and dynamic imports are excluded.

| Route | Files | Raw | Gzip | Brotli |
| --- | ---: | ---: | ---: | ---: |
| /play | 12 | 1016629 B (992.8 KiB) | 300603 B (293.6 KiB) | 259739 B (253.7 KiB) |
| /s/[pin] | 13 | 1039608 B (1015.2 KiB) | 308325 B (301.1 KiB) | 266637 B (260.4 KiB) |
| /host/[pin] | 13 | 1029064 B (1004.9 KiB) | 304704 B (297.6 KiB) | 263331 B (257.2 KiB) |
| /presentations/[id] | 12 | 1067147 B (1042.1 KiB) | 312063 B (304.7 KiB) | 269067 B (262.8 KiB) |

### Base comparison

Base SHA: `470317ea2aff64ed132102353248554b0253eba4`

| Route | Raw delta | Gzip delta | Brotli delta |
| --- | ---: | ---: | ---: |
| /play | +1716 B / 0.17% | +371 B / 0.12% | +207 B / 0.08% |
| /s/[pin] | +1716 B / 0.17% | +371 B / 0.12% | +202 B / 0.08% |
| /host/[pin] | +1716 B / 0.17% | +370 B / 0.12% | +200 B / 0.08% |
| /presentations/[id] | +1817 B / 0.17% | +388 B / 0.12% | +198 B / 0.07% |

No byte-size threshold is a release gate. Investigate material increases and preserve mobile join performance.
