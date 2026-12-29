// End-to-end smoke test for the realtime session engine.
// Usage: start the app (e.g. `PORT=3002 pnpm --filter @slide-solution/web dev`),
// then: `SMOKE_URL=http://localhost:3002 node scripts/smoke-session.mjs`
// Exits non-zero on the first failed check summary.

import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { contractPayload, rememberContractState } from "../../socket-contract.mjs";

const require = createRequire(new URL("../../../apps/web/package.json", import.meta.url));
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


// Structural mutations require the deck's current structure token; fetch it
// fresh before each call so the smoke stays correct after any prior op.
async function structureVersion(cookie, deckId) {
  const r = await trpcQuery("decks.get", { id: deckId }, cookie);
  return r.data?.structureVersion ?? 0;
}


const emitAck = (socket, event, payload) =>
  new Promise((resolve) => {
    const acknowledge = (ack) => resolve(rememberContractState(socket, ack));
    const outgoing = contractPayload(socket, event, payload);
    if (outgoing === undefined) socket.emit(event, acknowledge);
    else socket.emit(event, outgoing, acknowledge);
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

function waitForEvent(socket, event, timeoutMs = 5000, predicate = null) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeoutMs);
    const on = (v) => {
      if (predicate && !predicate(v)) return;
      clearTimeout(timer);
      socket.off(event, on);
      resolve(v);
    };
    socket.on(event, on);
  });
}

async function waitFor(predicate, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise((res) => setTimeout(res, 100));
  }
  return false;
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

  r = await trpc("decks.addSlide", { id: deckId, type: "pickanswer", structureVersion: await structureVersion(cookie, deckId), operationKey: randomUUID() }, cookie);
  const slideId = r.data?.id;
  check("decks.addSlide quiz", !!slideId);

  r = await trpcQuery("decks.get", { id: deckId }, cookie);
  const deckSlides0 = r.data?.slides ?? [];
  const lb0Id = deckSlides0[1]?.id;
  check(
    "addSlide quiz auto-inserts a leaderboard slide right after it",
    deckSlides0[1]?.type === "leaderboard" && deckSlides0[1]?.timerSeconds === null,
    deckSlides0.map((x) => ({ type: x.type, timer: x.timerSeconds, position: x.position })),
  );

  const quizData = {
    type: "pickanswer",
    title: "Smoke Q",
    question: "2+2?",
    options: ["3", "4"],
    correctIndex: 1,
  };
  r = await trpc(
    "decks.updateSlide",
    { deckId, slideId, version: 0, data: quizData, timerSeconds: 30 },
    cookie,
  );
  check("decks.updateSlide", r.status === 200 && !r.error);

  r = await trpc("decks.addSlide", { id: deckId, type: "pickanswer", structureVersion: await structureVersion(cookie, deckId), operationKey: randomUUID() }, cookie);
  const slide2Id = r.data?.id;
  check(
    "second quiz slide added with default 10s timer",
    !!slide2Id && r.data?.timerSeconds === 10,
    r.data,
  );
  const quizData2 = {
    type: "pickanswer",
    title: "Q2",
    question: "3+3?",
    options: ["5", "6"],
    correctIndex: 1,
  };
  r = await trpc(
    "decks.updateSlide",
    { deckId, slideId: slide2Id, version: 0, data: quizData2, timerSeconds: 10 },
    cookie,
  );
  check("decks.updateSlide Q2", r.status === 200 && !r.error);

  r = await trpcQuery("decks.get", { id: deckId }, cookie);
  const deckSlides1 = r.data?.slides ?? [];
  const lb1Id = deckSlides1[3]?.id;
  check(
    "second quiz auto-inserts its own leaderboard slide; saving does not duplicate it",
    deckSlides1.length === 4 &&
      deckSlides1[2]?.type === "pickanswer" &&
      deckSlides1[3]?.type === "leaderboard",
    deckSlides1.map((x) => x.type),
  );

  r = await trpc("decks.addSlide", { id: deckId, type: "poll", structureVersion: await structureVersion(cookie, deckId), operationKey: randomUUID() }, cookie);
  const pollId = r.data?.id;
  check("decks.addSlide poll (default 10s timer)", !!pollId && r.data?.timerSeconds === 10, r.data);
  r = await trpc(
    "decks.updateSlide",
    {
      deckId,
      slideId: pollId,
      version: 0,
      data: { type: "poll", title: "Poll", question: "Best city?", options: ["Shanghai", "Beijing", "Shenzhen"] },
      timerSeconds: 10,
    },
    cookie,
  );
  check("decks.updateSlide poll", r.status === 200 && !r.error, r.error);

  r = await trpc("decks.addSlide", { id: deckId, type: "wordcloud", structureVersion: await structureVersion(cookie, deckId), operationKey: randomUUID() }, cookie);
  const cloudId = r.data?.id;
  check("decks.addSlide wordcloud", !!cloudId && r.data?.timerSeconds === 10, r.data);
  r = await trpc(
    "decks.updateSlide",
    { deckId, slideId: cloudId, version: 0, data: { type: "wordcloud", title: "Cloud", prompt: "One word about China" }, timerSeconds: 10 },
    cookie,
  );
  check("decks.updateSlide wordcloud", r.status === 200 && !r.error, r.error);

  r = await trpc("decks.addSlide", { id: deckId, type: "opentext", structureVersion: await structureVersion(cookie, deckId), operationKey: randomUUID() }, cookie);
  const textId = r.data?.id;
  check("decks.addSlide opentext", !!textId && r.data?.timerSeconds === 10, r.data);
  r = await trpc(
    "decks.updateSlide",
    { deckId, slideId: textId, version: 0, data: { type: "opentext", title: "Feedback", prompt: "Any feedback?" }, timerSeconds: 10 },
    cookie,
  );
  check("decks.updateSlide opentext", r.status === 200 && !r.error, r.error);

  for (const timerSeconds of [null, undefined, 4, 5.5, 301]) {
    r = await trpc(
      "decks.updateSlide",
      {
        deckId,
        slideId: textId,
        version: 1,
        data: { type: "opentext", title: "Feedback", prompt: "Any feedback?" },
        timerSeconds,
      },
      cookie,
    );
    check(`reject invalid timer ${timerSeconds}`, r.status === 400 && !!r.error, r.data);
  }

  r = await trpc("decks.addSlide", { id: deckId, type: "spinner", structureVersion: await structureVersion(cookie, deckId), operationKey: randomUUID() }, cookie);
  const spinId = r.data?.id;
  check("decks.addSlide spinner (no timer on spinner slides)", !!spinId && r.data?.timerSeconds === null, r.data);
  r = await trpc(
    "decks.updateSlide",
    { deckId, slideId: spinId, version: 0, data: { type: "spinner", title: "Lucky draw" }, timerSeconds: 10 },
    cookie,
  );
  check("decks.updateSlide spinner", r.status === 200 && !r.error, r.error);

  r = await trpc("sessions.create", await sessionCreateInput(cookie, deckId), cookie);
  const pin = r.data?.pin;
  const sessionId = r.data?.sessionId;
  check("sessions.create returns 6-digit pin", typeof pin === "string" && !!sessionId && /^\d{6}$/.test(pin));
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

  // --- reactions are refused during the lobby (UI hides them there) ---
  const rLobby = await emitAck(p1s, "player:react", { type: "heart" });
  check("reaction rejected during lobby", rLobby?.ok === false && rLobby?.reason === "lobby", rLobby);

  const showP = waitForState(p1s, (s) => s.phase === "show");
  const startRes = await emitAck(host, "host:start");
  check("host:start ok", startRes?.ok === true);
  const stShow = await showP;
  check(
    "players see show on slide 0 with timer",
    stShow.slide?.id === slideId && stShow.phaseEndsAt !== null && stShow.slidesCount === 8,
  );

  // --- reactions: broadcast + 0.5s anti-flood throttle per participant ---
  const reactionP = waitForEvent(p1s, "reaction");
  const rA = await emitAck(p1s, "player:react", { type: "heart" });
  check("first reaction accepted", rA?.ok === true, rA);
  const reactionEv = await reactionP;
  check(
    "reaction broadcast with server-counted tally",
    reactionEv?.type === "heart" && reactionEv?.counts?.heart === 1,
    reactionEv,
  );
  const rB = await emitAck(p1s, "player:react", { type: "thumbsup" });
  check("immediate second reaction rejected (0.5s min interval)", rB?.ok === false && rB?.reason === "rate_limited", rB);
  await new Promise((res) => setTimeout(res, 600));
  const rC = await emitAck(p1s, "player:react", { type: "thumbsup" });
  check("reaction accepted again after 0.5s", rC?.ok === true, rC);
  const rBad = await emitAck(p1s, "player:react", { type: "clap" });
  check("unknown reaction type rejected", rBad?.ok === false && rBad?.reason === "invalid", rBad);

  check("correctIndex hidden during show", !("correctIndex" in (stShow.slide?.data ?? {})));

  const a1 = await emitAck(p1s, "player:answer", { slideId, payload: { optionIndex: 1 } });
  check("p1 correct answer accepted", a1?.ok === true);
  const a1dup = await emitAck(p1s, "player:answer", { slideId, payload: { optionIndex: 0 } });
  check("duplicate answer rejected", a1dup?.ok === false && a1dup?.reason === "duplicate");
  // wrong-slide answer while still in "show" (after all answered, the slide
  // auto-locks and the ack reason would be "locked" instead)
  const aBad = await emitAck(p2s, "player:answer", { slideId: "nope", payload: { optionIndex: 0 } });
  check("answer on wrong slide rejected", aBad?.ok === false && aBad?.reason === "wrong_slide");
  const autoLockP = waitForState(p1s, (s) => s.phase === "locked");
  const a2 = await emitAck(p2s, "player:answer", { slideId, payload: { optionIndex: 0 } });
  check("p2 wrong answer accepted", a2?.ok === true);
  const stLocked = await autoLockP;
  check(
    "quiz auto-locks when all participants answered (answeredCount 2/2, timer cleared)",
    stLocked.phase === "locked" &&
      stLocked.slideState?.answeredCount === 2 &&
      stLocked.phaseEndsAt === null,
    { phase: stLocked.phase, slideState: stLocked.slideState, phaseEndsAt: stLocked.phaseEndsAt },
  );

  const resultsP = waitForEvent(p1s, "results");
  const rev = await emitAck(host, "host:reveal");
  check("host:reveal on quiz ok", rev?.ok === true, rev);
  const resultsEvent = await resultsP;
  check(
    "quiz reveal results: counts [1,1] + correctIndex",
    resultsEvent?.slideId === slideId &&
      JSON.stringify(resultsEvent?.aggregate?.counts) === "[1,1]" &&
      resultsEvent?.aggregate?.correctIndex === 1,
    resultsEvent?.aggregate,
  );

  const lbP = waitForEvent(p1s, "leaderboard");
  const lbShowP = waitForState(p1s, (s) => s.phase === "show" && s.slideIndex === 1);
  await emitAck(host, "host:next"); // reveal -> leaderboard slide (index 1)
  const lb = await lbP;
  check(
    "leaderboard slide emits the ranking: Alice first with speed bonus > 500, Bob 0",
    lb?.entries?.[0]?.displayName === "Alice" &&
      lb?.entries?.[0]?.score > 500 &&
      lb?.entries?.find((e) => e.displayName === "Bob")?.score === 0,
    lb?.entries,
  );
  const stLb = await lbShowP;
  check(
    "leaderboard slide shows right after the quiz (index 1)",
    stLb.slide?.id === lb0Id && stLb.slide?.type === "leaderboard" && stLb.phase === "show",
    { id: stLb.slide?.id, type: stLb.slide?.type },
  );

  // advance to question 2: leaderboard -> show slide index 2
  const show2P = waitForState(p1s, (s) => s.phase === "show" && s.slideIndex === 2);
  await emitAck(host, "host:next");
  const stShow2 = await show2P;
  check(
    "question 2 shows with its own timer (not locked)",
    stShow2.slide?.id === slide2Id && stShow2.phase === "show" && stShow2.phaseEndsAt !== null,
    { phase: stShow2.phase, slide: stShow2.slide?.id, endsAt: stShow2.phaseEndsAt },
  );
  check(
    "player state broadcast is personalized (self present, Q2 not answered)",
    stShow2.self !== undefined && stShow2.self?.answeredSlideId === null,
    stShow2.self,
  );
  const deadlineLock = waitForState(p1s, (s) => s.phase === "locked" && s.slideIndex === 2, 15000);
  const a3 = await emitAck(p1s, "player:answer", { slideId: slide2Id, payload: { optionIndex: 1 } });
  check("answer accepted on question 2", a3?.ok === true, a3);
  for (const event of ["host:reveal", "host:next"]) {
    const early = await emitAck(host, event);
    check(event + " rejected while voting is open", early?.ok === false, early);
  }
  const expired = await deadlineLock;
  check("deadline closes Q2 without a full vote", expired.phaseEndsAt === null && expired.slideState.answeredCount === 1);
  const results2P = waitForEvent(p1s, "results");
  const rev2 = await emitAck(host, "host:reveal");
  check("host:reveal on Q2 ok", rev2?.ok === true, rev2);
  const results2 = await results2P;
  check(
    "Q2 reveal results counts [0,1]",
    results2?.slideId === slide2Id && JSON.stringify(results2?.aggregate?.counts) === "[0,1]",
    results2?.aggregate,
  );
  const lb2P = waitForState(p1s, (s) => s.phase === "show" && s.slideIndex === 3);
  await emitAck(host, "host:next"); // reveal -> leaderboard slide (index 3)
  const stLb2 = await lb2P;
  check(
    "second leaderboard slide shows (index 3)",
    stLb2.slide?.id === lb1Id && stLb2.slide?.type === "leaderboard",
    { id: stLb2.slide?.id, type: stLb2.slide?.type },
  );

  // reconnect: Alice drops and rejoins with her reconnectToken
  const token = p1join.reconnectToken;
  p1s.disconnect();
  await new Promise((res) => setTimeout(res, 300));
  const p1b = await connectSocket();
  const rejoin = await emitAck(p1b, "player:rejoin", { pin, reconnectToken: token });
  check(
    "rejoin recovers score and lands on the current leaderboard slide",
    rejoin?.ok === true &&
      rejoin?.state?.self?.score > 500 &&
      rejoin?.state?.slide?.id === lb1Id &&
      rejoin?.state?.self?.answeredSlideId === null,
    { self: rejoin?.state?.self, slide: rejoin?.state?.slide?.id },
  );

  // --- poll: replace-before-reveal ---
  const resultsLog = [];
  let lastPhase = null;
  p1b.on("state", (s) => {
    lastPhase = s.phase;
  });
  p1b.on("results", (r2) => resultsLog.push({ ...r2, phaseAtArrival: lastPhase }));

  const showPollP = waitForState(p1b, (s) => s.phase === "show" && s.slideIndex === 4);
  await emitAck(host, "host:next"); // leaderboard slide -> show poll
  const stPoll = await showPollP;
  check("poll slide shows (index 4)", stPoll.slide?.id === pollId && stPoll.phase === "show", {
    id: stPoll.slide?.id,
    phase: stPoll.phase,
  });

  const pa1 = await emitAck(p1b, "player:answer", { slideId: pollId, payload: { optionIndex: 0 } });
  check("poll answer accepted", pa1?.ok === true, pa1);
  const pa1b = await emitAck(p1b, "player:answer", { slideId: pollId, payload: { optionIndex: 1 } });
  check("poll re-answer replaces instead of duplicate-reject", pa1b?.ok === true, pa1b);
  const pa2 = await emitAck(p2s, "player:answer", { slideId: pollId, payload: { optionIndex: 1 } });
  check("p2 poll answer accepted", pa2?.ok === true, pa2);
  await new Promise((res) => setTimeout(res, 300));

  const revPoll = await emitAck(host, "host:reveal");
  check("host:reveal rejected on a non-quiz slide (poll)", revPoll?.ok === false, revPoll);
  const okPoll = await waitFor(() =>
    resultsLog.some(
      (r2) =>
        r2.slideId === pollId &&
        r2.aggregate?.type === "poll" &&
        JSON.stringify(r2.aggregate?.counts) === "[0,2,0]" &&
        r2.aggregate?.total === 2,
    ),
  );
  check(
    "poll live counts [0,2,0] total 2 during show (last vote wins)",
    okPoll,
    resultsLog.map((x) => ({ slideId: x.slideId, agg: x.aggregate, phase: x.phaseAtArrival })),
  );

  // --- wordcloud: live aggregate during show ---
  const showCloudP = waitForState(p1b, (s) => s.phase === "show" && s.slideIndex === 5);
  await emitAck(host, "host:next"); // show poll -> show wordcloud
  const stCloud = await showCloudP;
  check("wordcloud slide shows (index 5)", stCloud.slide?.id === cloudId && stCloud.phase === "show", {
    id: stCloud.slide?.id,
    phase: stCloud.phase,
  });

  const w1 = await emitAck(p1b, "player:answer", { slideId: cloudId, payload: { words: ["China", "Tech"] } });
  const w2 = await emitAck(p2s, "player:answer", { slideId: cloudId, payload: { words: ["china"] } });
  check("wordcloud answers accepted", w1?.ok === true && w2?.ok === true, [w1, w2]);
  const okCloud = await waitFor(() => {
    const r2 = resultsLog.filter((x) => x.slideId === cloudId && x.aggregate?.type === "wordcloud").pop();
    return (
      !!r2 &&
      r2.phaseAtArrival === "show" &&
      r2.aggregate.entries?.length === 2 &&
      r2.aggregate.entries?.[0]?.count === 2 &&
      r2.aggregate.entries?.some((e) => e.word === "Tech" && e.count === 1)
    );
  });
  check(
    "wordcloud live results during show: 'china' merged with 'China' (count 2)",
    okCloud,
    resultsLog.filter((x) => x.slideId === cloudId).map((x) => x.aggregate),
  );

  // --- opentext: live wall + reveal + highlight ---
  const showTextP = waitForState(p1b, (s) => s.phase === "show" && s.slideIndex === 6);
  await emitAck(host, "host:next"); // show wordcloud -> show opentext
  const stText = await showTextP;
  check("opentext slide shows (index 6)", stText.slide?.id === textId && stText.phase === "show", {
    id: stText.slide?.id,
    phase: stText.phase,
  });

  const t1 = await emitAck(p1b, "player:answer", { slideId: textId, payload: { text: "Great session!" } });
  const t2 = await emitAck(p2s, "player:answer", { slideId: textId, payload: { text: "Loved it" } });
  check("opentext answers accepted", t1?.ok === true && t2?.ok === true, [t1, t2]);
  const okWall = await waitFor(() => {
    const r2 = resultsLog.filter((x) => x.slideId === textId && Array.isArray(x.extras?.answers)).pop();
    return (
      !!r2 &&
      r2.phaseAtArrival === "show" &&
      r2.extras.answers.length === 2 &&
      r2.aggregate?.type === "opentext" &&
      r2.aggregate?.total === 2
    );
  });
  check("opentext live answer wall during show (2 answers)", okWall, resultsLog.filter((x) => x.slideId === textId));

  const revText = await emitAck(host, "host:reveal");
  check("host:reveal rejected on a non-quiz slide (opentext)", revText?.ok === false, revText);

  const wall = resultsLog[resultsLog.length - 1];
  const targetId = wall?.extras?.answers?.[0]?.id;
  const diffP = waitForEvent(p1b, "state_diff");
  const hl = await emitAck(host, "host:action", { action: "highlight", payload: { answerId: targetId } });
  check("host:action highlight ok", hl?.ok === true, hl);
  const diff = await diffP;
  check("state_diff carries slideState.highlightedAnswerId", diff?.slideState?.highlightedAnswerId === targetId, diff);
  const okHl = await waitFor(() => {
    const r2 = resultsLog.filter((x) => x.slideId === textId && x.extras?.answers?.some((a) => a.highlighted)).pop();
    return !!r2 && r2.extras.answers.find((a) => a.id === targetId)?.highlighted === true;
  });
  check("results re-emitted with highlighted answer", okHl, resultsLog.slice(-1)[0]?.extras?.answers);

  // --- spinner wheel: server-side draw, host exclusion ---
  const spinWrong = await emitAck(host, "host:action", { action: "spin" });
  check(
    "host:action spin rejected on a non-spinner slide",
    spinWrong?.ok === false && spinWrong?.reason === "wrong_slide",
    spinWrong,
  );

  const showSpinP = waitForState(p1b, (s) => s.phase === "show" && s.slideIndex === 7);
  await emitAck(host, "host:next"); // show opentext -> show spinner
  const stSpin = await showSpinP;
  check("spinner slide shows (index 7)", stSpin.slide?.id === spinId && stSpin.phase === "show", {
    id: stSpin.slide?.id,
    phase: stSpin.phase,
  });

  const wheelColors = stSpin.slideState?.wheelColors;
  const colorValues = wheelColors ? Object.values(wheelColors) : [];
  check(
    "spinner slide carries server-assigned wheelColors, one per participant, no adjacent duplicates",
    wheelColors != null &&
      Object.keys(wheelColors).length === stSpin.participants.length &&
      colorValues.length === new Set(colorValues).size &&
      stSpin.participants.every((p, i) => {
        const next = stSpin.participants[(i + 1) % stSpin.participants.length];
        return wheelColors[p.id] !== wheelColors[next.id];
      }),
    { participants: stSpin.participants.length, colors: colorValues },
  );

  const spinResultP = waitForEvent(p1b, "slide:event", 5000, (ev) => ev?.name === "spin_result");
  const spin1 = await emitAck(host, "host:action", { action: "spin" });
  const allIds = [p1join.participantId, p2join.participantId];
  const spin1Winner = spin1?.event?.data?.winnerId;
  check(
    "host:action spin ok, winner drawn among participants",
    spin1?.ok === true && allIds.includes(spin1Winner),
    spin1,
  );
  const spinEv = await spinResultP;
  check(
    "players receive spin_result slide:event broadcast (winner + 2 eligible)",
    spinEv?.slideId === spinId &&
      spinEv?.data?.winnerId === spin1Winner &&
      spinEv?.data?.eligibleIds?.length === 2 &&
      typeof spinEv?.data?.spunAt === "number",
    spinEv,
  );

  const diffSpinP = waitForEvent(p1b, "state_diff");
  const rem = await emitAck(host, "host:action", { action: "spin_remove", payload: { participantId: spin1Winner } });
  check("host:action spin_remove ok", rem?.ok === true, rem);
  const diffSpin = await diffSpinP;
  check(
    "state_diff carries slideState.excludedIds with the removed winner",
    Array.isArray(diffSpin?.slideState?.excludedIds) && diffSpin.slideState.excludedIds.includes(spin1Winner),
    diffSpin,
  );

  const otherId = allIds.find((id) => id !== spin1Winner);
  const spin2 = await emitAck(host, "host:action", { action: "spin" });
  check(
    "second spin cannot redraw the excluded winner (1 eligible left)",
    spin2?.ok === true && spin2?.event?.data?.winnerId === otherId && spin2?.event?.data?.eligibleIds?.length === 1,
    spin2?.event?.data,
  );

  await emitAck(host, "host:action", { action: "spin_remove", payload: { participantId: otherId } });
  const spin3 = await emitAck(host, "host:action", { action: "spin" });
  check("spin with zero eligible participants rejected", spin3?.ok === false && spin3?.reason === "no_eligible", spin3);

  // --- late join: the game is running (spinner slide in "show") and join must still work ---
  const p3s = await connectSocket();
  const p3join = await emitAck(p3s, "player:join", { pin, displayName: "Carol" });
  check(
    "late join during a running game is accepted with the current snapshot",
    p3join?.ok === true &&
      p3join?.state?.phase === "show" &&
      p3join?.state?.slide?.id === spinId &&
      p3join?.state?.participants?.length === 3,
    p3join?.ok
      ? { phase: p3join.state?.phase, slide: p3join.state?.slide?.id, participants: p3join.state?.participants?.length }
      : p3join,
  );

  const endP = waitForState(p2s, (s) => s.phase === "ended");
  await emitAck(host, "host:end");
  await endP;
  check("host:end broadcasts ended", true);

  const lateS = await connectSocket();
  const lateJoin = await emitAck(lateS, "player:join", { pin, displayName: "Late" });
  check(
    "join rejected once the session has ended",
    lateJoin?.ok === false && lateJoin?.reason === "session_not_found",
    lateJoin,
  );
  lateS.disconnect();

  // --- ended session stays viewable within the grace window ---
  const viewerEnd = await connectSocket();
  const vHello = await emitAck(viewerEnd, "viewer:hello", { pin });
  check(
    "viewer:hello ok on ended session within grace (thank-you screen)",
    vHello?.ok === true && vHello?.state?.phase === "ended",
    vHello,
  );
  viewerEnd.disconnect();
  // p1s was disconnected by the mid-game reconnect check: use a fresh socket
  // with Alice's token (an ack on a disconnected socket would never arrive).
  const p1c = await connectSocket();
  // the mid-game rejoin rotated the token: use the latest one from its ack
  const p1rejoinEnd = await emitAck(p1c, "player:rejoin", { pin, reconnectToken: rejoin.reconnectToken });
  check(
    "rejoin ok on ended session within grace (phase ended)",
    p1rejoinEnd?.ok === true && p1rejoinEnd?.state?.phase === "ended",
    p1rejoinEnd,
  );
  p1c.disconnect();
  const pageRes = await fetch(`${BASE}/s/${pin}`);
  check("GET /s/[pin] still 200 right after end (grace window)", pageRes.status === 200, pageRes.status);
  const hostPageRes = await fetch(`${BASE}/host/${pin}?sessionId=${encodeURIComponent(sessionId)}`, { redirect: "manual" });
  check(
    "GET exact host console URL redirects anonymous to /login within grace (302)",
    (hostPageRes.status === 307 || hostPageRes.status === 308) &&
      (hostPageRes.headers.get("location") ?? "").includes("/login"),
    { status: hostPageRes.status, location: hostPageRes.headers.get("location") },
  );
  const ghostPage = await fetch(`${BASE}/s/000000`);
  check("GET /s/[pin] is 404 for an unknown PIN", ghostPage.status === 404, ghostPage.status);

  // --- after the grace window the ended session 404s like an unknown PIN ---
  // Only runs when the server was started with a shortened grace
  // (ENDED_SESSION_GRACE_MS=…); the smoke then sets SMOKE_GRACE_MS to the same
  // value so it does not wait the production 10 minutes.
  const graceEnv = process.env.SMOKE_GRACE_MS;
  const graceMs = graceEnv !== undefined && graceEnv !== "" ? Number(graceEnv) : null;
  if (graceMs !== null && Number.isFinite(graceMs) && graceMs >= 0) {
    await new Promise((res) => setTimeout(res, graceMs + 500));
    const afterGrace = await fetch(`${BASE}/s/${pin}`);
    check(
      "GET /s/[pin] is 404 once the grace window has expired",
      afterGrace.status === 404,
      afterGrace.status,
    );
    const viewerLate = await connectSocket();
    const vLate = await emitAck(viewerLate, "viewer:hello", { pin });
    check(
      "viewer:hello rejected after the grace window",
      vLate?.ok === false && vLate?.reason === "session_not_found",
      vLate,
    );
    viewerLate.disconnect();
  } else {
    console.log("SKIP  post-grace 404 checks (set SMOKE_GRACE_MS and ENDED_SESSION_GRACE_MS to enable)");
  }

  // --- regression: the opentext wall must not leak answers across sessions
  // that share the same deck (slides are per-deck, answers are per-session) ---
  r = await trpc("sessions.create", await sessionCreateInput(cookie, deckId), cookie);
  const pin2 = r.data?.pin;
  const host2 = await connectSocket({ Cookie: cookie });
  const hello2 = await emitAck(host2, "host:hello", { pin: pin2 });
  check("second session on the same deck created", hello2?.ok === true, hello2);
  const ghost = await connectSocket();
  const ghostJoin = await emitAck(ghost, "player:join", { pin: pin2, displayName: "Ghost" });
  check("ghost joins session 2", ghostJoin?.ok === true, ghostJoin);
  const ghostResults = [];
  ghost.on("results", (x) => ghostResults.push(x));
  const showOt2P = waitForState(ghost, (s) => s.phase === "show" && s.slideIndex === 6);
  await emitAck(host2, "host:start");
  for (let i = 0; i < 6; i++) {
    if (i === 0 || i === 2) {
      const vote = await emitAck(ghost, "player:answer", {
        slideId: i === 0 ? slideId : slide2Id, payload: { optionIndex: 0 },
      });
      check("ghost answers quiz before advancing", vote?.ok === true, vote);
    }
    await emitAck(host2, "host:next");
  } // -> show opentext (index 6)
  await showOt2P;
  const ghostAns = await emitAck(ghost, "player:answer", {
    slideId: textId,
    payload: { text: "only-in-session-2" },
  });
  check("ghost answer accepted in session 2", ghostAns?.ok === true, ghostAns);
  const okNoLeak = await waitFor(() => {
    const r2 = ghostResults.filter((x) => x.slideId === textId && Array.isArray(x.extras?.answers)).pop();
    return !!r2 && r2.extras.answers.length === 1;
  });
  const wall2 = ghostResults.filter((x) => x.slideId === textId).pop()?.extras?.answers ?? [];
  check(
    "opentext wall in session 2 shows ONLY session-2 answers (no cross-session leak)",
    okNoLeak && wall2.length === 1 && wall2[0]?.displayName === "Ghost" && wall2[0]?.text === "only-in-session-2",
    wall2,
  );
  await emitAck(host2, "host:end");
  host2.disconnect();
  ghost.disconnect();

  // --- CSV export (owner only) ---
  r = await trpcQuery("sessions.exportCsv", { sessionId }, cookie);
  const csv = r.data?.csv ?? "";
  check(
    "sessions.exportCsv returns session metadata",
    r.status === 200 && !r.error && csv.includes(`session,pin,${pin}`) && csv.includes(`session,session_id,${sessionId}`),
    r.error ?? csv.slice(0, 120),
  );
  const aliceLine = csv.split("\r\n").find((l) => l.startsWith("participants,Alice,"));
  const aliceScore = Number(aliceLine?.split(",")[2] ?? "0");
  const bobLine = csv.split("\r\n").find((l) => l.startsWith("participants,Bob,"));
  check(
    "csv participants sorted by score, Alice > 500 (two correct quizzes)",
    !!aliceLine && !!bobLine && aliceScore > 500 && csv.indexOf(aliceLine) < csv.indexOf(bobLine),
    { aliceLine, bobLine },
  );
  const answerRows = csv.split("\r\n").filter((l) => l.startsWith("answers,"));
  check(
    "csv answers section covers quiz, poll, wordcloud and opentext",
    ["pickanswer", "poll", "wordcloud", "opentext"].every((t) => answerRows.some((l) => l.includes(`,${t},`))) &&
      answerRows.length >= 5,
    answerRows,
  );
  const email2 = `smoke-${Date.now()}b@example.com`;
  const r2 = await trpc("auth.register", { email: email2, password: "password123" });
  const r3 = await trpcQuery("sessions.exportCsv", { sessionId }, r2.cookie);
  check(
    "exportCsv rejected for non-owner",
    r3.status >= 400 || r3.error !== null,
    { status: r3.status, error: r3.error },
  );

  // --- rate limiting (fixed window; Redis down -> memory fallback).
  // join is limited PER PIN (300/60s), not per IP: venue Wi-Fi NATs share one IP.
  const joinHammer = [];
  for (let i = 0; i < 305; i++) {
    const s = await connectSocket();
    joinHammer.push(await emitAck(s, "player:join", { pin: "000000", displayName: `Hammer${i}` }));
    s.disconnect();
  }
  check(
    "player:join rate limited after 300/60s per PIN",
    joinHammer.some((a) => a?.ok === false && a?.reason === "rate_limited"),
    joinHammer.map((a) => a?.reason).filter((r, i, arr) => i === arr.indexOf(r)),
  );

  const authHammer = [];
  for (let i = 0; i < 12; i++) {
    authHammer.push(
      await trpc("auth.register", {
        email: `smoke-hammer-${Date.now()}-${i}@example.com`,
        password: "password123",
      }),
    );
  }
  check(
    "auth.register rate limited (HTTP 429) after 10/60s per IP",
    authHammer.some((a) => a.status === 429 || a.error?.data?.code === "TOO_MANY_REQUESTS"),
    authHammer.map((a) => a.status),
  );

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
