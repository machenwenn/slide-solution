## Player bundle report

Built SHA: `85899cac3455c596da95c464a399d2ac3ae198ed`
Node: v22.24.0; Next.js: 15.5.29; generated: 2026-12-26T18:25:57.626Z

Initial JavaScript is the deduplicated union of `/layout` and each route's manifest entries. CSS and dynamic imports are excluded.

| Route | Files | Raw | Gzip | Brotli |
| --- | ---: | ---: | ---: | ---: |
| /play | 12 | 1014508 B (990.7 KiB) | 300088 B (293.1 KiB) | 259371 B (253.3 KiB) |
| /s/[pin] | 13 | 1037487 B (1013.2 KiB) | 307810 B (300.6 KiB) | 266287 B (260.0 KiB) |
| /host/[pin] | 13 | 1026943 B (1002.9 KiB) | 304187 B (297.1 KiB) | 262967 B (256.8 KiB) |
| /presentations/[id] | 12 | 1064927 B (1040.0 KiB) | 311532 B (304.2 KiB) | 268674 B (262.4 KiB) |

### Base comparison

Base SHA: `c8a477b352a7180d2947e4551fbf17a5d5a6f995`

| Route | Raw delta | Gzip delta | Brotli delta |
| --- | ---: | ---: | ---: |
| /play | -35812 B / -3.41% | -9878 B / -3.19% | -8251 B / -3.08% |
| /s/[pin] | -35812 B / -3.34% | -9877 B / -3.11% | -8239 B / -3.00% |
| /host/[pin] | -35812 B / -3.37% | -9882 B / -3.15% | -8255 B / -3.04% |
| /presentations/[id] | -27461 B / -2.51% | -7287 B / -2.29% | -6180 B / -2.25% |

No byte-size threshold is a release gate. Investigate material increases and preserve mobile join performance.
