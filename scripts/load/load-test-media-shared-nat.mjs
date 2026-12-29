// Media read load test for shared-NAT venue scenarios: N concurrent players
// behind the SAME client IP (venue Wi-Fi NAT) join one session and load the
// graphic media of the active content slide.
//
// The script separates setup (register, deck, uploads, session, joins) from
// the timed measurement window. All players wait at a barrier until every
// socket is ready on the correct slide, then issue their media reads
// concurrently on the same event, matching the concurrency the application
// uses within a single slide.
//
// Usage: start the app (e.g. `PORT=3002 pnpm --filter @slide-solution/web dev`),
// then: `SMOKE_URL=http://localhost:3002 node --import tsx scripts/load/load-test-media-shared-nat.mjs`
//
// Env:
//   PLAYERS=100        concurrent players behind the shared IP (default 100)
//   IMAGES=1           distinct images on the active slide (default 1)
//   SHARED_IP=10.99.0.1  the single client IP all players share (default 10.99.0.1)
//   MODE=reference     "reference" issues HEAD then GET per image (legacy
//                      browser resolver behaviour); "real" issues GET only
//                      (default: reference)
//   SECOND_PASS=1      run a second server-side pass after the cold pass to
//                      measure warm server caches (default 0). This is NOT a
//                      browser cache test; it repeats Node fetch calls.
//   FIXTURE=varied     "varied" generates deterministic realistic fixtures
//                      (landscape, portrait, transparent PNG, GIF) via sharp;
//                      "pixel" keeps the historical 1x1 PNG witness
//                      (default: pixel)
//
// Timing capture per request: start -> response headers -> full body read.
// Reports per pass: players expected/actual, images expected/succeeded,
// bytes, errors grouped by status, HEAD/GET header latency and GET full-body
// latency (p50/p95/max), and how many participants saw every image.
// Exits non-zero if any check fails.

import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { contractPayload, rememberContractState } from "../socket-contract.mjs";
import { contentDataFromGraphic, contentGraphic } from "../../packages/shared/src/index.ts";
import { summarizePassResults } from "./media-metrology.mjs";

const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { io } = require("socket.io-client");
const sharp = require("sharp");

const BASE = process.env.SMOKE_URL ?? "http://localhost:3001";
const PLAYERS = Number(process.env.PLAYERS ?? 100);
const IMAGES = Number(process.env.IMAGES ?? 1);
const SHARED_IP = process.env.SHARED_IP ?? "10.99.0.1";
const MODE = process.env.MODE ?? "reference";
const SECOND_PASS = process.env.SECOND_PASS === "1";
const FIXTURE = process.env.FIXTURE ?? "pixel";
const HOST_IP = process.env.HOST_IP ?? "10.99.0.254";
const SETUP_IP = process.env.SETUP_IP ?? "10.99.0.253";

if (MODE !== "reference" && MODE !== "real") {
  console.error(`invalid MODE=${MODE}; expected "reference" or "real"`);
  process.exit(2);
}

async function trpc(path, input, cookie) {
  const res = await fetch(`${BASE}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": SETUP_IP,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify({ "0": { json: input } }),
  });
  const setCookie = res.headers.get("set-cookie");
  const body = await res.json();
  return {
    data: body?.[0]?.result?.data?.json ?? null,
    error: body?.[0]?.error?.json ?? null,
    cookie: setCookie ? setCookie.split(";")[0] : cookie,
    status: res.status,
  };
}

async function trpcQuery(path, input, cookie) {
  const inputParam = encodeURIComponent(JSON.stringify({ "0": { json: input } }));
  const res = await fetch(`${BASE}/api/trpc/${path}?batch=1&input=${inputParam}`, {
    headers: {
      "x-forwarded-for": SETUP_IP,
      ...(cookie ? { cookie } : {}),
    },
  });
  const body = await res.json();
  const entry = body?.[0];
  return {
    data: entry?.result?.data?.json ?? null,
    error: entry?.error?.json ?? null,
    status: res.status,
  };
}

async function sessionCreateInput(cookie, deckId) {
  const g = await trpcQuery("decks.get", { id: deckId }, cookie);
  return {
    deckId,
    deckVersion: g.data?.version ?? 0,
    structureVersion: g.data?.structureVersion ?? 0,
    slideVersions: Object.fromEntries((g.data?.slides ?? []).map((s) => [s.id, s.version])),
  };
}

const emitAck = (socket, event, payload) =>
  new Promise((resolve) => {
    const acknowledge = (ack) => resolve(rememberContractState(socket, ack));
    const outgoing = contractPayload(socket, event, payload);
    if (outgoing === undefined) socket.emit(event, acknowledge);
    else socket.emit(event, outgoing, acknowledge);
  });

function connectSocket(xff, cookie) {
  return io(BASE, {
    transports: ["websocket"],
    extraHeaders: {
      "X-Forwarded-For": xff,
      ...(cookie ? { Cookie: cookie } : {}),
    },
  });
}

function waitForState(socket, predicate, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout waiting for state")), timeoutMs);
    const onState = (s) => {
      if (predicate(s)) {
        clearTimeout(timer);
        socket.off("state", onState);
        resolve(s);
      }
    };
    socket.on("state", onState);
  });
}

// --- Fixtures ---------------------------------------------------------------

// Historical 1x1 PNG witness: tiny, technically valid, not representative of
// real photographic payloads.
function fixturePixelPng() {
  return {
    bytes: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
    mime: "image/png",
    name: "fixture-pixel.png",
  };
}

// Deterministic pseudo-random noise so fixtures are reproducible across runs.
function noiseBuffer(width, height, channels, seed) {
  const size = width * height * channels;
  const buf = Buffer.alloc(size);
  let state = seed;
  for (let i = 0; i < size; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    buf[i] = state & 0xff;
  }
  return buf;
}

// Realistic fixtures generated locally with sharp. Each call returns a
// distinct file so deduplication behaviour can be observed.
async function fixtureVaried(index) {
  const kind = index % 4;
  if (kind === 0) {
    // Landscape 1920x1080 with photographic-style noise complexity.
    const noise = noiseBuffer(1920, 1080, 3, 0xc0ffee + index);
    const bytes = await sharp(noise, { raw: { width: 1920, height: 1080, channels: 3 } })
      .jpeg({ quality: 85 })
      .toBuffer();
    return { bytes, mime: "image/jpeg", name: `fixture-landscape-${index}.jpg` };
  }
  if (kind === 1) {
    // Portrait 1080x1350.
    const noise = noiseBuffer(1080, 1350, 3, 0xbeef00 + index);
    const bytes = await sharp(noise, { raw: { width: 1080, height: 1350, channels: 3 } })
      .jpeg({ quality: 85 })
      .toBuffer();
    return { bytes, mime: "image/jpeg", name: `fixture-portrait-${index}.jpg` };
  }
  if (kind === 2) {
    // Transparent PNG carrying rendered text.
    const text = `Fixture ${index}`;
    const bytes = await sharp({
      text: {
        text: `<span foreground="white" font_size="72pt">${text}</span>`,
        rgba: true,
      },
      width: 800,
      height: 200,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
      .png()
      .toBuffer();
    return { bytes, mime: "image/png", name: `fixture-text-${index}.png` };
  }
  // Short animated GIF (4 frames, 320x240).
  const frames = [];
  for (let f = 0; f < 4; f++) {
    const noise = noiseBuffer(320, 240, 3, 0x6a6000 + index * 16 + f);
    frames.push(await sharp(noise, { raw: { width: 320, height: 240, channels: 3 } })
      .gif()
      .toBuffer());
  }
  const bytes = await sharp(frames[0], { animated: true })
    .gif({ delay: [120, 120, 120, 120], loop: 0 })
    .toBuffer();
  // sharp cannot splice pre-encoded frames directly; fall back to a single
  // static GIF frame when animated assembly is unavailable.
  if (!bytes || bytes.byteLength === 0) {
    return { bytes: frames[0], mime: "image/gif", name: `fixture-gif-${index}.gif` };
  }
  return { bytes, mime: "image/gif", name: `fixture-gif-${index}.gif` };
}

async function buildFixtures(count) {
  const fixtures = [];
  for (let i = 0; i < count; i++) {
    fixtures.push(FIXTURE === "varied" ? await fixtureVaried(i) : fixturePixelPng());
  }
  return fixtures;
}

// --- Measurement ------------------------------------------------------------

// One media read with phase-level timing. Returns a result record; never
// throws -- failures are data.
async function timedRead(url, method, ip) {
  const start = performance.now();
  let headersAt = null;
  let status = 0;
  let bytes = 0;
  let error = null;
  try {
    const res = await fetch(url, {
      method,
      headers: { "x-forwarded-for": ip },
    });
    headersAt = performance.now();
    status = res.status;
    if (res.ok && method !== "HEAD") {
      const buf = await res.arrayBuffer();
      bytes = buf.byteLength;
    } else if (res.ok) {
      // Drain HEAD body (empty by definition) for connection reuse.
      await res.arrayBuffer();
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  const end = performance.now();
  return {
    method,
    status,
    error,
    bytes,
    headerMs: headersAt === null ? null : headersAt - start,
    totalMs: end - start,
  };
}

// One player's full slide read: every image concurrently, matching the
// browser which fires all <img> requests for a slide together.
async function playerReadAll(assetIds, urlFor, ip, mode) {
  const results = [];
  await Promise.all(
    assetIds.map(async (assetId) => {
      const url = urlFor(assetId);
      if (mode === "reference") {
        const head = await timedRead(url, "HEAD", ip);
        results.push(head);
        if (head.status !== 200) return;
      }
      const get = await timedRead(url, "GET", ip);
      results.push(get);
    }),
  );
  return results;
}

function summarizePass(label, passResults, playersExpected, imagesExpected) {
  const summary = summarizePassResults(passResults, playersExpected, imagesExpected);
  const { byStatus } = summary;

  console.log(`\n[${label}] players=${playersExpected} imagesPerSlide=${imagesExpected} mode=${MODE}`);
  console.log(`  players ready: ${summary.playersReady}/${playersExpected}`);
  console.log(`  images ok: ${summary.imagesOk}/${summary.imagesExpected}  players with all images: ${summary.playersWithAll}/${playersExpected}`);
  console.log(`  bytes: ${summary.totalBytes}`);
  console.log(`  statuses: ${[...byStatus.entries()].map(([k, v]) => `${k}=${v}`).join(" ")}`);
  if (summary.headHeaders.n > 0) {
    console.log(`  HEAD headers: n=${summary.headHeaders.n} p50=${summary.headHeaders.p50.toFixed(1)}ms p95=${summary.headHeaders.p95.toFixed(1)}ms max=${summary.headHeaders.max.toFixed(1)}ms`);
  }
  console.log(`  GET headers: n=${summary.getHeaders.n} p50=${summary.getHeaders.p50.toFixed(1)}ms p95=${summary.getHeaders.p95.toFixed(1)}ms max=${summary.getHeaders.max.toFixed(1)}ms`);
  console.log(`  GET full body: n=${summary.getTotal.n} p50=${summary.getTotal.p50.toFixed(1)}ms p95=${summary.getTotal.p95.toFixed(1)}ms max=${summary.getTotal.max.toFixed(1)}ms`);

  return summary.failures;
}

// --- Main -------------------------------------------------------------------

async function main() {
  // ---- Setup phase (not timed) ----
  const email = `media-load-${Date.now()}@example.com`;
  let r = await trpc("auth.register", { email, password: "password123" });
  if (r.status !== 200 || !r.data) throw new Error(`register failed: ${JSON.stringify(r.error)}`);
  const cookie = r.cookie;

  r = await trpc("decks.create", { title: "Media load deck" }, cookie);
  const deckId = r.data.id;

  const fixtures = await buildFixtures(IMAGES);
  const assetIds = [];
  for (let i = 0; i < fixtures.length; i++) {
    const fixture = fixtures[i];
    const form = new FormData();
    form.append("deckId", deckId);
    form.append("operationKey", randomUUID());
    form.append("file", new Blob([fixture.bytes], { type: fixture.mime }), fixture.name);
    const upload = await fetch(`${BASE}/api/media`, {
      method: "POST",
      headers: { "x-forwarded-for": SETUP_IP, cookie },
      body: form,
    });
    if (!upload.ok) throw new Error(`media import ${i} failed: ${upload.status}`);
    const imported = await upload.json();
    assetIds.push(imported.assetId);
    console.log(`fixture ${i}: ${fixture.name} ${fixture.bytes.byteLength} bytes -> ${imported.assetId}`);
  }

  const base = contentGraphic.createGraphicV2("text-image", {
    labels: { title: "Media load test", text: "", imageAlt: "Fixture image 0" },
    createId: (role) => role,
  });
  const baseImage = base.elements.image;
  if (baseImage?.kind !== "image") throw new Error("Missing base image element");
  const elements = { ...base.elements };
  const elementOrder = [...base.elementOrder];
  const readingOrder = [...base.readingOrder];
  elements.image = { ...baseImage, assetId: assetIds[0] };
  for (let i = 1; i < assetIds.length; i++) {
    const id = `image-${i}`;
    elements[id] = {
      ...baseImage,
      id,
      assetId: assetIds[i],
      rect: { x: 60 + i * 400, y: 200, width: 360, height: 270 },
    };
    elementOrder.push(id);
    readingOrder.push(id);
  }
  const slideData = contentDataFromGraphic({ ...base, elements, elementOrder, readingOrder });

  const deck = (await trpcQuery("decks.get", { id: deckId }, cookie)).data;
  r = await trpc("decks.addSlide", {
    id: deckId,
    type: "content",
    data: slideData,
    imageId: null,
    structureVersion: deck?.structureVersion ?? 0,
    operationKey: randomUUID(),
  }, cookie);
  if (r.error || !r.data?.id) throw new Error(`addSlide failed: ${JSON.stringify(r.error ?? r)}`);
  const slideId = r.data.id;

  r = await trpc("sessions.create", await sessionCreateInput(cookie, deckId), cookie);
  const pin = r.data.pin;
  const sessionId = r.data.sessionId;
  console.log(`session pin=${pin} players=${PLAYERS} images=${IMAGES} sharedIp=${SHARED_IP} mode=${MODE} fixture=${FIXTURE}`);

  const host = connectSocket(HOST_IP, cookie);
  await new Promise((res, rej) => {
    host.on("connect", res);
    host.on("connect_error", rej);
  });
  const hello = await emitAck(host, "host:hello", { pin });
  if (!hello?.ok) throw new Error("host hello failed: " + JSON.stringify(hello));

  // ---- Join phase (not timed) ----
  const sockets = [];
  const BATCH = 25;
  for (let start = 0; start < PLAYERS; start += BATCH) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(BATCH, PLAYERS - start) }, async (_, k) => {
        const s = connectSocket(SHARED_IP);
        await new Promise((res, rej) => {
          s.on("connect", res);
          s.on("connect_error", rej);
        });
        const join = await emitAck(s, "player:join", {
          pin,
          displayName: `player-${start + k}`,
        });
        if (!join?.ok) throw new Error(`join failed for player ${start + k}: ${JSON.stringify(join)}`);
        return s;
      }),
    );
    sockets.push(...batch);
  }
  console.log(`joined ${sockets.length} players from ${SHARED_IP}`);
  if (sockets.length !== PLAYERS) {
    console.error(`FAIL: expected ${PLAYERS} players, got ${sockets.length}`);
    process.exit(1);
  }

  // Start the session and wait until EVERY player sees the "show" phase on
  // slide 0. This is the barrier: no read starts before all players are ready.
  const readyBarriers = sockets.map((s) =>
    waitForState(s, (st) => st.phase === "show" && st.slideIndex === 0, 30_000),
  );
  await emitAck(host, "host:start");
  await Promise.all(readyBarriers);
  console.log(`all ${sockets.length} players ready on slide 0`);

  const urlFor = (assetId) =>
    `${BASE}/api/media/${encodeURIComponent(assetId)}?pin=${pin}&slideId=${slideId}&sessionId=${sessionId}`;

  // ---- Timed measurement passes ----
  const passes = SECOND_PASS ? ["cold", "second-server-pass"] : ["cold"];
  let failed = false;

  for (const pass of passes) {
    const tStart = performance.now();
    const passResults = await Promise.all(
      sockets.map(() => playerReadAll(assetIds, urlFor, SHARED_IP, MODE)),
    );
    const elapsed = performance.now() - tStart;
    const failures = summarizePass(pass, passResults, PLAYERS, IMAGES);
    console.log(`  wall clock: ${elapsed.toFixed(0)}ms`);
    for (const f of failures) {
      console.error(`FAIL [${pass}]: ${f}`);
      failed = true;
    }
  }

  // ---- Out-of-context requests must still be refused ----
  const wrongPinUrl = `${BASE}/api/media/${encodeURIComponent(assetIds[0])}?pin=000000&slideId=${slideId}`;
  const wrongRes = await fetch(wrongPinUrl, {
    headers: { "x-forwarded-for": SHARED_IP },
  });
  if (wrongRes.ok) {
    console.error("FAIL: out-of-context media request with wrong PIN was not refused");
    failed = true;
  } else {
    console.log(`ok - out-of-context request refused with status ${wrongRes.status}`);
  }

  // ---- Cleanup ----
  for (const s of sockets) s.disconnect();
  host.disconnect();

  if (failed) process.exit(1);
  console.log("\nMedia shared-NAT load test passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
