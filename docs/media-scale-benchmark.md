# Media scale benchmark comparison

> Historical local measurements for the two exact SHAs below, not a production
> capacity guarantee or a current CI result.

Baseline: `3fa8dca9e22d81a21df40d062edde4b7d64e878e` (`feat(content): preserve transparency and remove focal editing`). Comparison: `4b1dd0fd1ff98dda63247a80b2e97d8daaf11fa9` (`feat(media): group launch reads and bound descriptor cache`). Five repetitions per cell on isolated PostgreSQL `media_bench`, Chromium, and loopback production servers. Values are milliseconds; each cell is median / maximum.

| Mode | Slides | Phase | Baseline median / max | Grouped-read comparison median / max |
|---|---:|---|---:|---:|
| none | 10 | clientPreparation | 67.9 / 89.4 | 61.2 / 66.2 |
| none | 10 | sessionCreate | 20.1 / 21.0 | 16.4 / 22.8 |
| none | 10 | transaction | 11.9 / 15.1 | 9.6 / 15.6 |
| none | 10 | hostNavigation | 107.2 / 115.0 | 52.0 / 123.4 |
| none | 10 | total | 191.2 / 224.4 | 126.9 / 200.5 |
| none | 100 | clientPreparation | 137.4 / 168.1 | 122.4 / 186.1 |
| none | 100 | sessionCreate | 41.9 / 56.5 | 44.7 / 61.7 |
| none | 100 | transaction | 34.2 / 46.8 | 35.3 / 50.0 |
| none | 100 | hostNavigation | 151.0 / 168.9 | 145.5 / 153.5 |
| none | 100 | total | 324.3 / 393.5 | 329.6 / 384.3 |
| none | 500 | clientPreparation | 355.9 / 374.8 | 354.0 / 393.4 |
| none | 500 | sessionCreate | 104.4 / 111.8 | 92.1 / 121.4 |
| none | 500 | transaction | 98.4 / 107.7 | 86.9 / 107.5 |
| none | 500 | hostNavigation | 295.2 / 428.5 | 351.5 / 433.7 |
| none | 500 | total | 746.6 / 894.9 | 848.6 / 923.4 |
| repeated | 10 | clientPreparation | 67.1 / 77.0 | 67.0 / 78.6 |
| repeated | 10 | sessionCreate | 18.0 / 22.7 | 12.2 / 14.3 |
| repeated | 10 | transaction | 15.0 / 17.7 | 8.8 / 12.9 |
| repeated | 10 | hostNavigation | 49.4 / 104.5 | 47.4 / 99.8 |
| repeated | 10 | total | 140.4 / 182.7 | 136.9 / 177.7 |
| repeated | 100 | clientPreparation | 121.5 / 146.4 | 126.4 / 135.3 |
| repeated | 100 | sessionCreate | 86.6 / 92.8 | 36.3 / 58.8 |
| repeated | 100 | transaction | 82.5 / 88.7 | 35.1 / 47.5 |
| repeated | 100 | hostNavigation | 140.8 / 146.2 | 135.9 / 143.8 |
| repeated | 100 | total | 354.8 / 384.9 | 294.3 / 305.5 |
| repeated | 500 | clientPreparation | 418.3 / 433.9 | 343.3 / 412.3 |
| repeated | 500 | sessionCreate | 510.9 / 550.8 | 131.1 / 142.3 |
| repeated | 500 | transaction | 504.3 / 544.2 | 123.2 / 136.8 |
| repeated | 500 | hostNavigation | 453.9 / 515.1 | 304.1 / 454.4 |
| repeated | 500 | total | 1392.4 / 1484.1 | 780.3 / 935.5 |
| distinct | 10 | clientPreparation | 71.9 / 82.4 | 67.8 / 78.8 |
| distinct | 10 | sessionCreate | 17.6 / 28.5 | 13.3 / 30.7 |
| distinct | 10 | transaction | 13.5 / 23.4 | 8.2 / 23.4 |
| distinct | 10 | hostNavigation | 52.1 / 101.4 | 62.8 / 111.6 |
| distinct | 10 | total | 147.7 / 186.3 | 162.5 / 197.0 |
| distinct | 100 | clientPreparation | 116.6 / 137.2 | 123.2 / 137.6 |
| distinct | 100 | sessionCreate | 85.1 / 93.0 | 28.8 / 32.1 |
| distinct | 100 | transaction | 82.2 / 85.8 | 25.4 / 31.7 |
| distinct | 100 | hostNavigation | 140.7 / 147.5 | 148.2 / 157.7 |
| distinct | 100 | total | 353.3 / 362.5 | 297.3 / 326.2 |
| distinct | 500 | clientPreparation | 351.7 / 375.1 | 374.3 / 442.9 |
| distinct | 500 | sessionCreate | 410.9 / 480.1 | 129.1 / 136.2 |
| distinct | 500 | transaction | 404.2 / 475.6 | 124.1 / 130.2 |
| distinct | 500 | hostNavigation | 306.1 / 404.4 | 323.6 / 457.9 |
| distinct | 500 | total | 1098.4 / 1152.8 | 794.5 / 958.4 |

Editing checks: every deck recorded exactly one typing save and one pointer-movement save.

## Method and limits

- Baseline and current runs were sequential on the same local machine, with Node `v24.24.0`, PostgreSQL 17, Chromium, and production builds on loopback-only servers. The isolated `media_bench` database was migrated and empty before the comparison and clean afterward. No production or VPS configuration was changed.
- `clientPreparation` measures Present click to the `sessions.create` request, including any pending flush. `sessionCreate` measures that request through the complete response. `transaction` is the explicitly logged `prisma.$transaction` duration. `hostNavigation` measures the complete response to observable Host realtime readiness (the Start control), not merely a URL change.
- Fixtures contain real structured text-image graphics and real PNG bytes. `none` has null media IDs, `repeated` shares one medium, and `distinct` assigns one medium per slide. Every cell has five repetitions; the table reports median and maximum without imposing a machine-dependent budget.
- Typing median/max was 335.3/514.8 ms at baseline and 323.7/518.9 ms currently. Pointer movement median/max was 775.9/838.4 ms at baseline and 777.5/823.2 ms currently. Every deck produced exactly one save for each operation.
- The 500-slide no-media cell was mixed (transaction median 98.4 ms → 86.9 ms; total median 746.6 ms → 848.6 ms). This is reported as run variance, not hidden or presented as a universal improvement. The media-bound cells show the intended grouped-query effect, especially repeated 500 (504.3 ms → 123.2 ms transaction median) and distinct 500 (404.2 ms → 124.1 ms).
- `HOST_HELLO_RATE_LIMIT_MAX=100` and `MEDIA_BENCH_TRANSACTION_LOG=1` were used only for these isolated benchmark servers. Their defaults remain 30/min/IP and disabled logging respectively.

## Reproduce

Start a production server with the isolated database, an absolute temporary `MEDIA_STORAGE_DIR`, and the two benchmark flags above. Then run:

```bash
BASE_URL='http://127.0.0.1:3001' \
DATABASE_URL='postgresql://appuser@localhost/media_bench?host=/var/run/postgresql' \
MEDIA_STORAGE_DIR='/tmp/media-bench-current' \
BENCH_TRANSACTION_LOG='/tmp/media-bench-current-server.log' \
BENCH_LABEL='grouped-media-reads' BENCH_COUNTS='10,100,500' BENCH_REPETITIONS='5' \
BENCH_MODES='none,repeated,distinct' BENCH_OUTPUT='/tmp/media-bench-current.json' \
node --import tsx scripts/bench-media-scale.mjs
```

The script creates and cleans its own users, decks, sessions, media rows, and temporary files. `scripts/bench-editor-scale.mjs` remains the separate editor load/typing benchmark.
