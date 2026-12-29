// Media read load test for shared-NAT venue scenarios: N concurrent players
// behind the SAME client IP (venue Wi-Fi NAT) join one session and load the
// graphic media of the active content slide. Measures HEAD/GET/429/error
// rates, bytes transferred, and p95 image availability latency.
//
// The browser media resolver issues a HEAD (dimensions) before the GET
// (bytes) for each uncached image. Under a shared IP, the per-IP media read
// rate limit (120 req/min) can be exhausted by legitimate players.
//
// Usage: start the app (e.g. `PORT=3002 pnpm --filter @slide-solution/web dev`),
// then: `SMOKE_URL=http://localhost:3002 node --import tsx scripts/load/load-test-media-shared-nat.mjs`
//
// Env:
//   PLAYERS=100        concurrent players behind the shared IP (default 100)
//   IMAGES=1           distinct images on the active slide (default 1)
//   SHARED_IP=10.99.0.1  the single client IP all players share (default 10.99.0.1)
//   WARM=1             run a second pass with warm caches (default 0)
//
// Checks:
//   - every player can load every image (no 429 induced by nominal load)
//   - out-of-context requests (wrong PIN) are still refused
//   - reports HEAD/GET/429/error counts, bytes, and p95 latency per pass
// Exits non-zero if any check fails.

import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { contentDataFromGraphic, contentGraphic } from "../../packages/shared/src/index.ts";

const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { io } = require("socket.io-client");

const BASE = process.env.SMOKE_URL ?? "http://localhost:3001";
const PLAYERS = Number(process.env.PLAYERS ?? 100);
const IMAGES = Number(process.env.IMAGES ?? 1);
const SHARED_IP = process.env.SHARED_IP ?? "10.99.0.1";
const WARM = process.env.WARM === "1";
const HOST_IP = process.env.HOST_IP ?? "10.99.0.254";
const SETUP_IP = process.env.SETUP_IP ?? "10.99.0.253";

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    n: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: sorted[sorted.length - 1] ?? 0,
  };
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
    if (payload === undefined) socket.emit(event, resolve);
    else socket.emit(event, payload, resolve);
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

// Fetch a 1x1 PNG and return its bytes for upload as fixture media.
async function fixturePng() {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
}

async function main() {
  const email = `media-load-${Date.now()}@example.com`;
  let r = await trpc("auth.register", { email, password: "password123" });
  if (r.status !== 200 || !r.data) throw new Error(`register failed: ${JSON.stringify(r.error)}`);
  const cookie = r.cookie;

  r = await trpc("decks.create", { title: "Media load deck" }, cookie);
  const deckId = r.data.id;

  // Upload fixture media through the media import API.
  const png = await fixturePng();
  const assetIds = [];
  for (let i = 0; i < IMAGES; i++) {
    const form = new FormData();
    form.append("deckId", deckId);
    form.append("operationKey", randomUUID());
    form.append("file", new Blob([png], { type: "image/png" }), `fixture-${i}.png`);
    const upload = await fetch(`${BASE}/api/media`, {
      method: "POST",
      headers: {
        "x-forwarded-for": SETUP_IP,
        cookie,
      },
      body: form,
    });
    if (!upload.ok) throw new Error(`media import ${i} failed: ${upload.status}`);
    const imported = await upload.json();
    assetIds.push(imported.assetId);
  }

  // Build a V2 graphic content slide with the uploaded images using the
  // canonical factory so the document passes strict schema validation.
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

  // Create the slide with its full data in one atomic addSlide call.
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
  console.log(`session pin=${pin} players=${PLAYERS} images=${IMAGES} sharedIp=${SHARED_IP}`);

  const host = connectSocket(HOST_IP, cookie);
  await new Promise((res, rej) => {
    host.on("connect", res);
    host.on("connect_error", rej);
  });
  const hello = await emitAck(host, "host:hello", { pin });
  if (!hello?.ok) throw new Error("host hello failed: " + JSON.stringify(hello));

  // ---- Phase 1: N players join from the SAME shared IP ----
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

  // Start the session. Attach the state listener BEFORE the intent that
  // triggers the broadcast, and wait for the "show" phase (not "live").
  const firstShow = waitForState(
    sockets[0],
    (s) => s.phase === "show" && s.slideIndex === 0,
    15_000,
  );
  await emitAck(host, "host:start");
  await firstShow;

  // ---- Phase 2: media load passes (cold, then warm if WARM=1) ----
  const passes = WARM ? ["cold", "warm"] : ["cold"];
  let failed = false;

  for (const pass of passes) {
    const headLat = [];
    const getLat = [];
    let headCount = 0;
    let getCount = 0;
    let rateLimited = 0;
    let errors = 0;
    let totalBytes = 0;

    const tStart = Date.now();
    await Promise.all(
      sockets.map(async () => {
        for (const assetId of assetIds) {
          const url = `${BASE}/api/media/${encodeURIComponent(assetId)}?pin=${pin}&slideId=${slideId}&sessionId=${sessionId}`;
          // HEAD for dimensions (mimics the browser media resolver).
          const headStart = Date.now();
          const headRes = await fetch(url, {
            method: "HEAD",
            headers: { "x-forwarded-for": SHARED_IP },
          });
          headLat.push(Date.now() - headStart);
          headCount += 1;
          if (headRes.status === 429) { rateLimited += 1; continue; }
          if (!headRes.ok) { errors += 1; continue; }
          // GET for bytes.
          const getStart = Date.now();
          const getRes = await fetch(url, {
            headers: { "x-forwarded-for": SHARED_IP },
          });
          getLat.push(Date.now() - getStart);
          getCount += 1;
          if (getRes.status === 429) { rateLimited += 1; continue; }
          if (!getRes.ok) { errors += 1; continue; }
          const buf = await getRes.arrayBuffer();
          totalBytes += buf.byteLength;
        }
      }),
    );
    const elapsed = Date.now() - tStart;

    const headStats = stats(headLat);
    const getStats = stats(getLat);
    console.log(`\n[${pass}] players=${PLAYERS} images=${IMAGES} elapsed=${elapsed}ms`);
    console.log(`  HEAD: count=${headCount} p50=${headStats.p50}ms p95=${headStats.p95}ms max=${headStats.max}ms`);
    console.log(`  GET:  count=${getCount} p50=${getStats.p50}ms p95=${getStats.p95}ms max=${getStats.max}ms bytes=${totalBytes}`);
    console.log(`  429:  ${rateLimited}  errors: ${errors}`);

    if (rateLimited > 0) {
      console.error(`FAIL [${pass}]: ${rateLimited} requests were rate-limited (429) under nominal load`);
      failed = true;
    }
    if (errors > 0) {
      console.error(`FAIL [${pass}]: ${errors} requests failed with real errors`);
      failed = true;
    }
  }

  // ---- Phase 3: out-of-context requests must still be refused ----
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

  // ---- cleanup ----
  for (const s of sockets) s.disconnect();
  host.disconnect();

  if (failed) process.exit(1);
  console.log("\nMedia shared-NAT load test passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
