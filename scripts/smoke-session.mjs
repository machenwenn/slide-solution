// End-to-end smoke test for the realtime session engine.
// Usage: start the app (e.g. `PORT=3002 pnpm --filter @slide-solution/web dev`),
// then: `SMOKE_URL=http://localhost:3002 node scripts/smoke-session.mjs`
// Exits non-zero on the first failed check summary.

import { createRequire } from "node:module";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { io } = require("socket.io-client");

const BASE = process.env.SMOKE_URL ?? "http://localhost:3001";
const results = [];

function check(name, cond, extra) {
  results.push([name, !!cond]);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && extra !== undefined ? `  -> ${JSON.stringify(extra)}` : ""}`);
  if (!cond) process.exitCode = 1;
}

async function trpc(path, input, cookie) {
  const res = await fetch(`${BASE}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify({ "0": { json: input } }),
  });
  const setCookie = res.headers.get("set-cookie");
  const nextCookie = setCookie ? setCookie.split(";")[0] : cookie;
  const body = await res.json();
  const entry = body?.[0];
  return {
    data: entry?.result?.data?.json ?? null,
    error: entry?.error?.json ?? null,
    cookie: nextCookie,
    status: res.status,
  };
}

const emitAck = (socket, event, payload) =>
  new Promise((resolve) => {
    if (payload === undefined) socket.emit(event, resolve);
    else socket.emit(event, payload, resolve);
  });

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

function waitForEvent(socket, event, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeoutMs);
    socket.once(event, (v) => {
      clearTimeout(timer);
      resolve(v);
    });
  });
}

async function connectSocket(extraHeaders) {
  const s = io(BASE, { transports: ["websocket", "polling"], extraHeaders });
  await new Promise((res, rej) => {
    s.on("connect", res);
    s.on("connect_error", rej);
  });
  return s;
}

async function main() {
  const email = `smoke-${Date.now()}@example.com`;
  let r = await trpc("auth.register", { email, password: "password123" });
  check("auth.register", r.data?.user?.email === email);
  const cookie = r.cookie;

  r = await trpc("decks.create", { title: "Smoke deck" }, cookie);
  const deckId = r.data?.id;
  check("decks.create", !!deckId);

  r = await trpc("decks.addSlide", { id: deckId, type: "quiz" }, cookie);
  const slideId = r.data?.id;
  check("decks.addSlide quiz", !!slideId);

  const quizData = {
    type: "quiz",
    title: "Smoke Q",
    question: "2+2?",
    options: ["3", "4"],
    correctIndex: 1,
  };
  r = await trpc(
    "decks.updateSlide",
    { deckId, slideId, data: quizData, timerSeconds: 30 },
    cookie,
  );
  check("decks.updateSlide", r.status === 200 && !r.error);

  r = await trpc("sessions.create", { deckId }, cookie);
  const pin = r.data?.pin;
  check("sessions.create returns 6-digit pin", typeof pin === "string" && /^\d{6}$/.test(pin));
  console.log("  pin =", pin);

  const host = await connectSocket({ Cookie: cookie });
  const hello = await emitAck(host, "host:hello", { pin });
  check("host:hello ok, lobby phase", hello?.ok === true && hello?.state?.phase === "lobby", hello);
  const hostLobbyUpdates = [];
  const hostStates = [];
  host.on("lobby_update", (l) => hostLobbyUpdates.push(l));
  host.on("state", (s) => hostStates.push(s));

  const p1s = await connectSocket();
  const p1join = await emitAck(p1s, "player:join", { pin, displayName: "Alice" });
  check("player join ok with snapshot", p1join?.ok === true && p1join?.state?.phase === "lobby", p1join);
  const p2s = await connectSocket();
  const p2join = await emitAck(p2s, "player:join", { pin, displayName: "Bob" });
  check("player 2 join ok", p2join?.ok === true, p2join);
  check("lobby has 2 participants", p2join?.state?.participants?.length === 2);
  await new Promise((res) => setTimeout(res, 300));
  check(
    "host receives lobby_update with 2 players (dynamic)",
    hostLobbyUpdates.some((l) => l.participants?.length === 2),
    hostLobbyUpdates,
  );
  check(
    "host receives state broadcast with 2 participants (dynamic)",
    hostStates.some((s) => s.participants?.length === 2),
    hostStates.map((s) => s.participants?.length),
  );

  const showP = waitForState(p1s, (s) => s.phase === "show");
  const startRes = await emitAck(host, "host:start");
  check("host:start ok", startRes?.ok === true);
  const stShow = await showP;
  check(
    "players see show on slide 0 with timer",
    stShow.slide?.id === slideId && stShow.phaseEndsAt !== null && stShow.slidesCount === 1,
  );
  check("correctIndex hidden during show", !("correctIndex" in (stShow.slide?.data ?? {})));

  const a1 = await emitAck(p1s, "player:answer", { slideId, payload: { optionIndex: 1 } });
  check("p1 correct answer accepted", a1?.ok === true);
  const a1dup = await emitAck(p1s, "player:answer", { slideId, payload: { optionIndex: 0 } });
  check("duplicate answer rejected", a1dup?.ok === false && a1dup?.reason === "duplicate");
  const a2 = await emitAck(p2s, "player:answer", { slideId, payload: { optionIndex: 0 } });
  check("p2 wrong answer accepted", a2?.ok === true);
  const aBad = await emitAck(p2s, "player:answer", { slideId: "nope", payload: { optionIndex: 0 } });
  check("answer on wrong slide rejected", aBad?.ok === false && aBad?.reason === "wrong_slide");

  const resultsP = waitForEvent(p1s, "results");
  const rev = await emitAck(host, "host:reveal");
  check("host:reveal ok", rev?.ok === true);
  const resultsEvent = await resultsP;
  check(
    "results aggregate counts [1,1] + correctIndex revealed",
    JSON.stringify(resultsEvent?.aggregate?.counts) === "[1,1]" && resultsEvent?.aggregate?.correctIndex === 1,
  );

  const lbP = waitForEvent(p1s, "leaderboard");
  await emitAck(host, "host:next");
  const lb = await lbP;
  check(
    "leaderboard: Alice first with speed bonus > 500, Bob 0",
    lb?.entries?.[0]?.displayName === "Alice" &&
      lb?.entries?.[0]?.score > 500 &&
      lb?.entries?.find((e) => e.displayName === "Bob")?.score === 0,
  );

  // reconnect: Alice drops and rejoins with her reconnectToken
  const token = p1join.reconnectToken;
  p1s.disconnect();
  await new Promise((res) => setTimeout(res, 300));
  const p1b = await connectSocket();
  const rejoin = await emitAck(p1b, "player:rejoin", { reconnectToken: token });
  check(
    "rejoin recovers score + answered slide",
    rejoin?.ok === true &&
      rejoin?.state?.self?.score > 500 &&
      rejoin?.state?.self?.answeredSlideId === slideId,
  );

  const endP = waitForState(p2s, (s) => s.phase === "ended");
  await emitAck(host, "host:end");
  await endP;
  check("host:end broadcasts ended", true);

  host.disconnect();
  p2s.disconnect();
  p1b.disconnect();

  const failed = results.filter(([, ok]) => !ok);
  console.log(failed.length === 0 ? `ALL ${results.length} CHECKS PASSED` : `${failed.length}/${results.length} CHECKS FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("SMOKE ERROR", e);
  process.exit(1);
});
