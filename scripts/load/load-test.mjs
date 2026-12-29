// Load test for the realtime engine: N concurrent players (default 200) join
// one session by PIN, answer quiz slides, and we measure latencies.
//
// Usage: start the app (e.g. `PORT=3002 pnpm --filter @slide-solution/web dev`),
// then: `SMOKE_URL=http://localhost:3002 PLAYERS=200 node scripts/load-test.mjs`
//
// Each player socket sends a distinct X-Forwarded-For header, simulating
// distinct client IPs behind nginx (the join rate limit is per IP).
// Exits non-zero if thresholds are exceeded (see THRESHOLDS below).

import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { contractPayload, rememberContractState } from "../socket-contract.mjs";

const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { io } = require("socket.io-client");

const BASE = process.env.SMOKE_URL ?? "http://localhost:3001";
const PLAYERS = Number(process.env.PLAYERS ?? 200);
const SLIDES_TO_PLAY = Number(process.env.SLIDES ?? 3);

const THRESHOLDS = {
  minJoinSuccess: PLAYERS, // all players must join
  joinP95Ms: 3000,
  answerP95Ms: 2000,
  resultsAllMs: 5000, // every player must receive the reveal broadcast
};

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

// Distinct X-Forwarded-For for the load test's own API calls, so the per-IP
// auth rate limit (10/min) is not shared with other local clients (e.g. smoke).
const LOAD_API_IP = process.env.LOAD_API_IP ?? "10.9.9.8";

async function trpc(path, input, cookie) {
  const res = await fetch(`${BASE}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": LOAD_API_IP,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify({ "0": { json: input } }),
  });
  const setCookie = res.headers.get("set-cookie");
  const body = await res.json();
  return {
    data: body?.[0]?.result?.data?.json ?? null,
    cookie: setCookie ? setCookie.split(";")[0] : cookie,
    status: res.status,
  };
}
async function trpcQuery(path, input, cookie) {
  const inputParam = encodeURIComponent(JSON.stringify({ "0": { json: input } }));
  const res = await fetch(`${BASE}/api/trpc/${path}?batch=1&input=${inputParam}`, {
    headers: cookie ? { cookie } : {},
  });
  const body = await res.json();
  const entry = body?.[0];
  return {
    data: entry?.result?.data?.json ?? null,
    error: entry?.error?.json ?? null,
    status: res.status,
  };
}

// Session creation requires the versions the caller just flushed; build them
// from a fresh deck read (deck content version, structure token, and every
// slide version the snapshot trigger will copy).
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

function waitForState(socket, predicate, timeoutMs = 5000) {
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

async function main() {
  const email = `load-${Date.now()}@example.com`;
  let r = await trpc("auth.register", { email, password: "password123" });
  const cookie = r.cookie;

  r = await trpc("decks.create", { title: "Load deck" }, cookie);
  const deckId = r.data.id;
  const slideIds = [];
  // Fresh deck: the structure token starts at 0 and each successful add
  // increments it by one (verified server-side in the same transaction).
  let structureVersion = 0;
  for (let i = 0; i < SLIDES_TO_PLAY; i++) {
    r = await trpc("decks.addSlide", { id: deckId, type: "pickanswer", structureVersion, operationKey: randomUUID() }, cookie);
    structureVersion += 1;
    const slideId = r.data.id;
    slideIds.push(slideId);
    await trpc(
      "decks.updateSlide",
      {
        deckId,
        slideId,
        version: 0,
        data: {
          type: "pickanswer",
          title: `Load Q${i + 1}`,
          question: `Question ${i + 1}?`,
          options: ["A", "B", "C", "D"],
          correctIndex: i % 4,
        },
        timerSeconds: 30,
      },
      cookie,
    );
  }
  r = await trpc("sessions.create", await sessionCreateInput(cookie, deckId), cookie);
  const pin = r.data.pin;
  console.log(`session pin=${pin} players=${PLAYERS} slides=${SLIDES_TO_PLAY}`);

  const host = connectSocket("10.9.9.9", cookie);
  await new Promise((res, rej) => {
    host.on("connect", res);
    host.on("connect_error", rej);
  });
  const hello = await emitAck(host, "host:hello", { pin });
  if (!hello?.ok) throw new Error("host hello failed: " + JSON.stringify(hello));

  // ---- phase 1: N players join (batched to avoid fd bursts) ----
  const joinLat = [];
  let joinOk = 0;
  const sockets = new Array(PLAYERS);
  const BATCH = 25;
  const tJoinStart = Date.now();
  for (let start = 0; start < PLAYERS; start += BATCH) {
    await Promise.all(
      Array.from({ length: Math.min(BATCH, PLAYERS - start) }, async (_, k) => {
        const i = start + k;
        const s = connectSocket(`10.1.${Math.floor(i / 250)}.${i % 250 + 1}`);
        sockets[i] = s;
        await new Promise((res, rej) => {
          s.on("connect", res);
          s.on("connect_error", rej);
        });
        const t0 = Date.now();
        const ack = await emitAck(s, "player:join", { pin, displayName: `P${i}` });
        joinLat.push(Date.now() - t0);
        if (ack?.ok) joinOk++;
      }),
    );
  }
  const joinWall = Date.now() - tJoinStart;
  const joinStats = stats(joinLat);
  console.log(
    `join: ok=${joinOk}/${PLAYERS} wall=${joinWall}ms p50=${joinStats.p50}ms p95=${joinStats.p95}ms max=${joinStats.max}ms`,
  );

  // ---- phase 2: host starts, players answer each slide, host reveals ----
  const answerLat = [];
  let answerOk = 0;
  let answerTotal = 0;
  let resultsTotal = 0;
  // attach the state listener BEFORE the intent that triggers the broadcast
  const firstShow = waitForState(
    sockets[0],
    (s) => s.phase === "show" && s.slideIndex === 0,
  );
  await emitAck(host, "host:start");
  await firstShow;

  for (let slide = 0; slide < SLIDES_TO_PLAY; slide++) {
    // for slide > 0, the previous iteration's nextShow wait already
    // confirmed this slide is on screen

    // everyone answers (pseudo-random option), staggered
    await Promise.all(
      sockets.map(async (s, i) => {
        if (!s) return;
        const delay = Math.floor(Math.random() * 800);
        await new Promise((res) => setTimeout(res, delay));
        const t0 = Date.now();
        const ack = await emitAck(s, "player:answer", {
          slideId: slideIds[slide],
          payload: { optionIndex: i % 4 },
        });
        answerTotal++;
        answerLat.push(Date.now() - t0);
        if (ack?.ok) answerOk++;
      }),
    );

    // reveal and wait until every player received the results broadcast
    const tReveal = Date.now();
    let resultsReceived = 0;
    const resultsP = Promise.all(
      sockets.map(
        (s) =>
          new Promise((res) => {
            if (!s) return res();
            const onResults = (payload) => {
              if (payload?.slideId !== slideIds[slide]) return;
              clearTimeout(timer);
              s.off("results", onResults);
              resultsReceived++;
              res();
            };
            const timer = setTimeout(() => {
              s.off("results", onResults);
              res();
            }, THRESHOLDS.resultsAllMs);
            s.on("results", onResults);
          }),
      ),
    );
    await emitAck(host, "host:reveal");
    await resultsP;
    resultsTotal += resultsReceived;
    const resultsWall = Date.now() - tReveal;
    console.log(
      `slide ${slide}: answers ok=${answerOk}/${answerTotal} results received=${resultsReceived}/${PLAYERS} reveal wall=${resultsWall}ms`,
    );

    if (slide < SLIDES_TO_PLAY - 1) {
      // addSlide auto-inserts a leaderboard after each quiz, so the next quiz
      // is not at slideIndex slide+1 — hop host:next until the shown slide is
      // one of ours. Attach the waiter ONCE, before the first hop.
      const nextShow = waitForState(
        sockets[0],
        (s) => s.phase === "show" && s.slide?.id === slideIds[slide + 1],
      );
      for (let hop = 0; hop < 4; hop++) {
        await emitAck(host, "host:next");
        const reached = await Promise.race([
          nextShow.then(() => true),
          new Promise((r) => setTimeout(() => r(false), 800)),
        ]);
        if (reached) break;
      }
      await nextShow;
    }
  }
  const answerStats = stats(answerLat);
  console.log(
    `answers: ok=${answerOk}/${answerTotal} p50=${answerStats.p50}ms p95=${answerStats.p95}ms max=${answerStats.max}ms`,
  );

  await emitAck(host, "host:end");
  host.disconnect();
  sockets.forEach((s) => s?.disconnect());

  const expected = PLAYERS * SLIDES_TO_PLAY;
  const failed =
    answerTotal !== expected ||
    answerOk !== expected ||
    resultsTotal !== expected ||
    joinOk < THRESHOLDS.minJoinSuccess ||
    joinStats.p95 > THRESHOLDS.joinP95Ms ||
    answerStats.p95 > THRESHOLDS.answerP95Ms;

  console.log(JSON.stringify({ joinStats, answerStats, joinOk, answerOk, answerTotal, resultsTotal, expected, thresholds: THRESHOLDS }, null, 2));
  console.log(failed ? "LOAD TEST FAILED (thresholds exceeded)" : "LOAD TEST PASSED");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error("LOAD TEST ERROR", e);
  process.exit(1);
});
