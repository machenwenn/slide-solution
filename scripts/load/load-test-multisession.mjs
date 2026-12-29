// Multi-session load test: SESSIONS concurrent sessions (default 5) x PLAYERS
// players each (default 40), as a complement to the single-session 1 x 200
// scenario in load-test.mjs. Verifies not only throughput but ISOLATION:
// sessions, answers, leaderboards and Socket.IO events must never leak across
// rooms (rooms are keyed by PIN, `session:<pin>`).
//
// Usage: start the app (e.g. `PORT=3002 pnpm --filter @slide-solution/web dev`),
// then: `SMOKE_URL=http://localhost:3002 node scripts/load-test-multisession.mjs`
// Env: SESSIONS=5 PLAYERS=40 SLIDES=2
//
// Checks:
//  - every player joins its own session only
//  - every socket receives only events of its own session (state.pin,
//    results.slideId, leaderboard/lobby_update participant names, slide:event)
//  - each session's quiz results aggregate counts exactly its own 40 answers
//  - each session's leaderboard contains only its own players, and only
//    players who answered correctly have a score > 0
// Exits non-zero if any check fails.

import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { contractPayload, rememberContractState } from "../socket-contract.mjs";

const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));

const { io } = require("socket.io-client");

const BASE = process.env.SMOKE_URL ?? "http://localhost:3001";
const SESSIONS = Number(process.env.SESSIONS ?? 5);
const PLAYERS = Number(process.env.PLAYERS ?? 40);
const SLIDES_TO_PLAY = Number(process.env.SLIDES ?? 2);

const THRESHOLDS = {
  joinP95Ms: 5000,
  answerP95Ms: 3000,
  resultsAllMs: 8000,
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

// Distinct X-Forwarded-For per API call so the per-IP auth rate limit
// (10/min) is not shared across the many tRPC calls this scenario makes.
let apiCall = 0;
function apiIp() {
  return `10.9.8.${(apiCall++ % 250) + 1}`;
}

async function trpc(path, input, cookie) {
  const res = await fetch(`${BASE}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": apiIp(),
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

function waitForState(socket, predicate, timeoutMs = 8000) {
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

// ---------------------------------------------------------------------------

async function main() {
  const violations = []; // cross-session event leaks
  const note = (msg) => violations.push(msg);

  const email = `load-multi-${Date.now()}@example.com`;
  let r = await trpc("auth.register", { email, password: "password123" });
  const cookie = r.cookie;

  // One deck + one live session per scenario session, quiz correctIndex
  // distinct per session (s % 4) so a cross-session answer mix-up would show
  // up in the per-session aggregates.
  const sessions = [];
  for (let s = 0; s < SESSIONS; s++) {
    r = await trpc("decks.create", { title: `Multi deck ${s}` }, cookie);
    const deckId = r.data.id;
    const slideIds = [];
    const correctIndex = s % 4;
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
          version: 0,
          deckId,
          slideId,
          data: {
            type: "pickanswer",
            title: `S${s} Q${i + 1}`,
            question: `Session ${s} question ${i + 1}?`,
            options: ["A", "B", "C", "D"],
            correctIndex,
          },
          timerSeconds: 30,
        },
        cookie,
      );
    }
    r = await trpc("sessions.create", await sessionCreateInput(cookie, deckId), cookie);
    sessions.push({ s, pin: r.data.pin, slideIds, correctIndex });
  }
  const allSlideIds = new Map(); // slideId -> session index
  sessions.forEach((sess) => sess.slideIds.forEach((id) => allSlideIds.set(id, sess.s)));
  console.log(
    `multi-session load: sessions=${SESSIONS} players/session=${PLAYERS} slides=${SLIDES_TO_PLAY} pins=${sessions.map((x) => x.pin).join(",")}`,
  );

  // Attach isolation listeners on a socket: every realtime event it receives
  // must belong to its own session.
  function watchSocket(socket, own) {
    const prefix = `S${own.s}-`;
    socket.on("state", (st) => {
      if (st?.pin !== own.pin) note(`state leak: socket S${own.s} got pin ${st?.pin}`);
      // Player sockets receive personalized snapshots carrying `self`.
      if (own.isPlayer && st?.self) {
        own.lastScore = st.self.score;
      }
    });
    socket.on("results", (p) => {
      if (!own.slideIds.includes(p?.slideId)) note(`results leak: session ${own.s} got slideId ${p?.slideId}`);
    });
    socket.on("leaderboard", (p) => {
      for (const e of p?.entries ?? []) {
        if (!String(e?.displayName ?? "").startsWith(prefix)) {
          note(`leaderboard leak: session ${own.s} got entry ${e?.displayName}`);
        }
      }
      own.lastLeaderboard = p;
    });
    socket.on("lobby_update", (p) => {
      for (const pt of p?.participants ?? []) {
        if (!String(pt?.displayName ?? "").startsWith(prefix)) {
          note(`lobby leak: session ${own.s} got participant ${pt?.displayName}`);
        }
      }
    });
    socket.on("slide:event", (p) => {
      if (!own.slideIds.includes(p?.slideId)) note(`slide:event leak: session ${own.s} got slideId ${p?.slideId}`);
    });
  }

  // ---- phase 1: hosts + all players join concurrently ----
  const joinLat = [];
  let joinOk = 0;
  const tJoinStart = Date.now();
  await Promise.all(
    sessions.map(async (sess) => {
      const host = connectSocket(`10.9.9.${sess.s + 1}`, cookie);
      await new Promise((res, rej) => {
        host.on("connect", res);
        host.on("connect_error", rej);
      });
      const hello = await emitAck(host, "host:hello", { pin: sess.pin });
      if (!hello?.ok) throw new Error(`host hello failed for pin ${sess.pin}: ${JSON.stringify(hello)}`);
      sess.host = host;
      watchSocket(host, { s: sess.s, pin: sess.pin, slideIds: sess.slideIds, isPlayer: false });

      const BATCH = 20;
      for (let start = 0; start < PLAYERS; start += BATCH) {
        await Promise.all(
          Array.from({ length: Math.min(BATCH, PLAYERS - start) }, async (_, k) => {
            const i = start + k;
            const sock = connectSocket(`10.2.${sess.s}.${i + 1}`);
            sess[`p${i}`] = sock;
            await new Promise((res, rej) => {
              sock.on("connect", res);
              sock.on("connect_error", rej);
            });
            const own = {
              s: sess.s,
              pin: sess.pin,
              slideIds: sess.slideIds,
              isPlayer: true,
              i,
              lastScore: 0,
              lastLeaderboard: null,
            };
            sess[`own${i}`] = own;
            watchSocket(sock, own);
            const t0 = Date.now();
            const ack = await emitAck(sock, "player:join", {
              pin: sess.pin,
              displayName: `S${sess.s}-P${i}`,
            });
            joinLat.push(Date.now() - t0);
            if (ack?.ok) joinOk++;
          }),
        );
      }
    }),
  );
  const joinStats = stats(joinLat);
  console.log(
    `join: ok=${joinOk}/${SESSIONS * PLAYERS} wall=${Date.now() - tJoinStart}ms p50=${joinStats.p50}ms p95=${joinStats.p95}ms max=${joinStats.max}ms`,
  );

  // ---- phase 2: run all sessions concurrently ----
  const answerLat = [];
  let answerOk = 0;
  let answerTotal = 0;
  let resultsTotal = 0;

  async function runSession(sess) {
    const players = Array.from({ length: PLAYERS }, (_, i) => sess[`p${i}`]);
    const firstShow = waitForState(players[0], (st) => st.phase === "show" && st.slideIndex === 0);
    await emitAck(sess.host, "host:start");
    await firstShow;

    for (let slide = 0; slide < SLIDES_TO_PLAY; slide++) {
      const slideId = sess.slideIds[slide];
      await Promise.all(
        players.map(async (sock, i) => {
          const delay = Math.floor(Math.random() * 800);
          await new Promise((res) => setTimeout(res, delay));
          const t0 = Date.now();
          const ack = await emitAck(sock, "player:answer", {
            slideId,
            payload: { optionIndex: i % 4 },
          });
          answerTotal++;
          answerLat.push(Date.now() - t0);
          if (ack?.ok) answerOk++;
        }),
      );

      // Reveal; every player of THIS session must receive the results.
      let resultsReceived = 0;
      let aggregate = null;
      const resultsP = Promise.all(
        players.map(
          (sock) =>
            new Promise((res) => {
              const onResults = (payload) => {
                if (payload?.slideId !== slideId) return;
                clearTimeout(timer);
                sock.off("results", onResults);
                resultsReceived++;
                if (!aggregate && payload.aggregate) aggregate = payload.aggregate;
                res();
              };
              const timer = setTimeout(() => {
                sock.off("results", onResults);
                res();
              }, THRESHOLDS.resultsAllMs);
              sock.on("results", onResults);
            }),
        ),
      );
      await emitAck(sess.host, "host:reveal");
      await resultsP;
      resultsTotal += resultsReceived;
      console.log(
        `session ${sess.s} (pin ${sess.pin}) slide ${slide}: results received=${resultsReceived}/${PLAYERS} aggregate=${JSON.stringify(aggregate)}`,
      );

      // Answers isolation: the aggregate must count exactly this session's
      // PLAYERS answers, with exactly PLAYERS/4 on this session's correctIndex
      // (player i answers i % 4).
      if (!aggregate || aggregate.total !== PLAYERS) {
        note(`session ${sess.s} slide ${slide}: aggregate.total=${aggregate?.total} expected ${PLAYERS}`);
      } else if (aggregate.counts?.[sess.correctIndex] !== Math.floor(PLAYERS / 4)) {
        note(
          `session ${sess.s} slide ${slide}: counts[${sess.correctIndex}]=${aggregate.counts?.[sess.correctIndex]} expected ${Math.floor(PLAYERS / 4)}`,
        );
      }

      if (slide < SLIDES_TO_PLAY - 1) {
        // addSlide auto-inserts a leaderboard after each quiz; hop host:next
        // until the next quiz slide is on screen.
        const nextShow = waitForState(
          players[0],
          (st) => st.phase === "show" && st.slide?.id === sess.slideIds[slide + 1],
        );
        for (let hop = 0; hop < 4; hop++) {
          await emitAck(sess.host, "host:next");
          const reached = await Promise.race([
            nextShow.then(() => true),
            new Promise((res) => setTimeout(() => res(false), 800)),
          ]);
          if (reached) break;
        }
        await nextShow;
      } else {
        // Final hop to the closing leaderboard slide.
        const lbP = Promise.all(
          players.map(
            (sock) =>
              new Promise((res) => {
                const onLb = () => {
                  clearTimeout(timer);
                  sock.off("leaderboard", onLb);
                  res();
                };
                const timer = setTimeout(res, THRESHOLDS.resultsAllMs);
                sock.on("leaderboard", onLb);
              }),
          ),
        );
        await emitAck(sess.host, "host:next");
        await lbP;
      }
    }

    // Leaderboard isolation + scoring: top 10 of THIS session only, and only
    // the PLAYERS/4 players who answered correctly may have score > 0.
    const lb = sess[`own0`]?.lastLeaderboard;
    if (!lb || !Array.isArray(lb.entries) || lb.entries.length === 0) {
      note(`session ${sess.s}: no leaderboard received at the end`);
    } else {
      for (const e of lb.entries) {
        if (e.score <= 0) note(`session ${sess.s}: leaderboard entry ${e.displayName} has score ${e.score} (expected > 0 for top 10)`);
      }
    }

    // Per-player score check from the personalized state snapshots.
    for (let i = 0; i < PLAYERS; i++) {
      const own = sess[`own${i}`];
      const correct = i % 4 === sess.correctIndex;
      if (correct && !(own.lastScore > 0)) note(`session ${sess.s} player ${i}: expected score > 0, got ${own.lastScore}`);
      if (!correct && own.lastScore !== 0) note(`session ${sess.s} player ${i}: expected score 0, got ${own.lastScore}`);
    }

    await emitAck(sess.host, "host:end");
  }

  await Promise.all(sessions.map(runSession));

  sessions.forEach((sess) => {
    sess.host.disconnect();
    for (let i = 0; i < PLAYERS; i++) sess[`p${i}`]?.disconnect();
  });

  const answerStats = stats(answerLat);
  console.log(
    `answers: ok=${answerOk}/${answerTotal} p50=${answerStats.p50}ms p95=${answerStats.p95}ms max=${answerStats.max}ms resultsTotal=${resultsTotal}/${SESSIONS * PLAYERS * SLIDES_TO_PLAY}`,
  );

  const expected = SESSIONS * PLAYERS;
  const expectedAnswers = expected * SLIDES_TO_PLAY;
  const failed =
    joinOk !== expected ||
    answerTotal !== expectedAnswers ||
    answerOk !== expectedAnswers ||
    resultsTotal !== expectedAnswers ||
    violations.length > 0 ||
    joinStats.p95 > THRESHOLDS.joinP95Ms ||
    answerStats.p95 > THRESHOLDS.answerP95Ms;

  console.log(
    JSON.stringify(
      { joinStats, answerStats, joinOk, answerOk, answerTotal, resultsTotal, violations },
      null,
      2,
    ),
  );
  console.log(failed ? "MULTI-SESSION LOAD TEST FAILED" : "MULTI-SESSION LOAD TEST PASSED");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error("MULTI-SESSION LOAD TEST ERROR", e);
  process.exit(1);
});
