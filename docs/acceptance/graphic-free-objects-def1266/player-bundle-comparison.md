## Player bundle report

Built SHA: `def12664fd2f2bd61cfae808825116519c0f42d0`
Node: v22.24.0; Next.js: 15.5.29; generated: 2026-12-26T21:12:31.637Z

Initial JavaScript is the deduplicated union of `/layout` and each route's manifest entries. CSS and dynamic imports are excluded.

| Route | Files | Raw | Gzip | Brotli |
| --- | ---: | ---: | ---: | ---: |
| /play | 12 | 1023516 B (999.5 KiB) | 302201 B (295.1 KiB) | 261150 B (255.0 KiB) |
| /s/[pin] | 13 | 1046495 B (1022.0 KiB) | 309920 B (302.7 KiB) | 268050 B (261.8 KiB) |
| /host/[pin] | 13 | 1035951 B (1011.7 KiB) | 306297 B (299.1 KiB) | 264743 B (258.5 KiB) |
| /presentations/[id] | 12 | 1098970 B (1073.2 KiB) | 320238 B (312.7 KiB) | 276082 B (269.6 KiB) |

### Base comparison

Base SHA: `802d133b4dd58c601f0b21feaa99b2ec95c7c500`

| Route | Raw delta | Gzip delta | Brotli delta |
| --- | ---: | ---: | ---: |
| /play | +6893 B / 0.68% | +1602 B / 0.53% | +1422 B / 0.55% |
| /s/[pin] | +6893 B / 0.66% | +1600 B / 0.52% | +1419 B / 0.53% |
| /host/[pin] | +6893 B / 0.67% | +1599 B / 0.52% | +1413 B / 0.54% |
| /presentations/[id] | +31829 B / 2.98% | +8186 B / 2.62% | +7003 B / 2.60% |

No byte-size threshold is a release gate. Investigate material increases and preserve mobile join performance.
