import { mkdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { DecodeLimiter, processImage } from "../../apps/web/src/server/media/image-pipeline.ts";
import { animatedGif } from "../../apps/web/src/server/media/testing/gif-fixtures.ts";

const output = process.env.BENCH_OUTPUT;
const repetitions = Number(process.env.BENCH_REPETITIONS ?? 12);
const width = Number(process.env.BENCH_GIF_WIDTH ?? 640);
const height = Number(process.env.BENCH_GIF_HEIGHT ?? 320);
if (!output || !isAbsolute(output)) throw new Error("BENCH_OUTPUT must be an absolute path");
if (!Number.isInteger(repetitions) || repetitions < 1) throw new Error("BENCH_REPETITIONS must be positive");
if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
  throw new Error("GIF dimensions must be positive integers");
}
if (typeof globalThis.gc !== "function") {
  throw new Error("Run with node --expose-gc so measurements include a collected baseline");
}

const config = {
  maxInputBytes: 10 * 1024 * 1024,
  maxInputPixels: 24_000_000,
  maxOutputLongSide: 2560,
  maxAnimationFrames: 200,
};
const input = await animatedGif(width, height);
const limiter = new DecodeLimiter(2);

async function normalize() {
  const result = await processImage(input, config, limiter);
  if (result.frames !== 3 || result.width !== width || result.height !== height) {
    throw new Error("Unexpected normalized GIF descriptor");
  }
}

await normalize();
globalThis.gc();
const samples = [];
for (let index = 0; index < repetitions; index += 1) {
  const started = performance.now();
  await normalize();
  const elapsedMs = performance.now() - started;
  globalThis.gc();
  const memory = process.memoryUsage();
  samples.push({
    iteration: index + 1,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    rssBytes: memory.rss,
    heapUsedBytes: memory.heapUsed,
    externalBytes: memory.external,
    arrayBuffersBytes: memory.arrayBuffers,
  });
}

const first = samples[0];
const last = samples[samples.length - 1];
if (!first || !last) throw new Error("Missing memory samples");
const report = {
  fixture: { width, height, frames: 3, inputBytes: input.byteLength },
  repetitions,
  node: process.version,
  samples,
  summary: {
    firstRssBytes: first.rssBytes,
    lastRssBytes: last.rssBytes,
    rssGrowthBytes: last.rssBytes - first.rssBytes,
    peakRssBytes: Math.max(...samples.map((sample) => sample.rssBytes)),
    peakHeapUsedBytes: Math.max(...samples.map((sample) => sample.heapUsedBytes)),
    peakExternalBytes: Math.max(...samples.map((sample) => sample.externalBytes)),
    medianElapsedMs: samples.map((sample) => sample.elapsedMs).sort((a, b) => a - b)[
      Math.floor(samples.length / 2)
    ],
  },
};
await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report.summary));
