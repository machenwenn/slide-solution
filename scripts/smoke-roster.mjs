// Smoke test: roster semantics — connected-only display list vs persisted
// session data, kick as a mark (kickedAt), multi-window same session ID, and
// auto-rejoin via the reconnect token.
//
// Usage: start the app (e.g. `pnpm dev`), then:
//   `SMOKE_URL=http://localhost:3001 node scripts/smoke-roster.mjs`
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

const require = createRequire(new URL("../apps/web/server.mts", import.meta.url));
const { io } = require("socket.io-client");
const { PrismaClient } = createRequire(new URL("../package.json", import.meta.url))("@prisma/client");

const BASE = process.env.SMOKE_URL ?? "http://localhost:3001";
const prisma = new PrismaClient();
const results = [];
function check(name, cond, extra) {
  results.push([name, !!cond]);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && extra !== undefined ? `  -> ${JSON.stringify(extra)}` : ""}`);
  if (!cond) process.exitCode = 1;
}
const emitAck = (socket, event, payload) =>
  new Promise((resolve) => {
    if (payload === undefined) socket.emit(event, resolve);
    else socket.emit(event, payload, resolve);
  });
async function trpc(path, input, cookie) {
  const res = await fetch(`${BASE}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ "0": { json: input } }),
  });
  const setCookie = res.headers.get("set-cookie");
  const body = await res.json();
  return {
    data: body?.[0]?.result?.data?.json ?? null,
    error: body?.[0]?.error?.json ?? null,
    cookie: setCookie ? setCookie.split(";")[0] : cookie,
  };
}
async function trpcQuery(path, input, cookie) {
  const inputParam = encodeURIComponent(JSON.stringify({ "0": { json: input } }));
  const res = await fetch(`${BASE}/api/trpc/${path}?batch=1&input=${inputParam}`, {
    headers: cookie ? { cookie } : {},
  });
  const body = await res.json();
  const entry = body?.[0];
  return { data: entry?.result?.data?.json ?? null, error: entry?.error?.json ?? null, status: res.status };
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

function connectSocket(extraHeaders) {
  return new Promise((res, rej) => {
    const s = io(BASE, { transports: ["websocket", "polling"], extraHeaders });
    s.on("connect", () => res(s));
    s.on("connect_error", rej);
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
/** Fresh viewer snapshot = the display roster exactly as host/projector see it. */
async function displayRoster(pin) {
  const v = await connectSocket();
  const ack = await emitAck(v, "viewer:hello", { pin });
  v.close();
  return ack?.ok ? ack.state.participants : [];
}
async function csvFor(sessionId, cookie) {
  const r = await trpcQuery("sessions.exportCsv", { sessionId }, cookie);
  return r.data?.csv ?? "";
}

// auth is rate limited per IP (10/min) and CI runs several smokes back to back
// from one IP — on 429, wait out the window and retry.
async function register(email) {
  let r = await trpc("auth.register", { email, password: "password123" });
  for (let attempt = 0; attempt < 3 && r.data?.user?.email !== email; attempt++) {
    await new Promise((res) => setTimeout(res, 61_000));
    r = await trpc("auth.register", { email, password: "password123" });
  }
  return r;
}

async function main() {
  // 1. user + deck + one quiz slide + session
  const email = `smoke-roster-${Date.now()}@example.com`;
  let r = await register(email);
  const cookie = r.cookie;
  check("auth.register", r.data?.user?.email === email, r.error);
  r = await trpc("decks.create", { title: "Roster deck" }, cookie);
  const deckId = r.data?.id;
  r = await trpc("decks.addSlide", { id: deckId, type: "pickanswer", structureVersion: await structureVersion(cookie, deckId), operationKey: randomUUID() }, cookie);
  const slideId = r.data?.id;
  r = await trpc("decks.updateSlide", {
    deckId, slideId, version: 0,
    data: { type: "pickanswer", title: "Q1", question: "2+2?", options: ["3", "4"], correctIndex: 1 },
    timerSeconds: 30,
  }, cookie);
  // Second quiz slide: needed to test the stale-socket guard while a slide
  // is still in "show" (after step 2 the session sits in "reveal").
  r = await trpc("decks.addSlide", { id: deckId, type: "pickanswer", structureVersion: await structureVersion(cookie, deckId), operationKey: randomUUID() }, cookie);
  const slideId2 = r.data?.id;
  r = await trpc("decks.updateSlide", {
    deckId, slideId: slideId2, version: 0,
    data: { type: "pickanswer", title: "Q2", question: "3+3?", options: ["5", "6"], correctIndex: 1 },
    timerSeconds: 30,
  }, cookie);
  check("deck with two quiz slides ready", !!deckId && !!slideId && !!slideId2 && !r.error, r.error);
  r = await trpc("sessions.create", await sessionCreateInput(cookie, deckId), cookie);
  const pin = r.data?.pin;
  const sessionId = r.data?.sessionId;
  check("sessions.create returns 6-digit pin", !!pin && !!sessionId && /^\d{6}$/.test(pin), r.error ?? pin);

  const host = await connectSocket({ cookie });
  let ack = await emitAck(host, "host:hello", { pin });
  check("host:hello ok", ack.ok === true, ack);

  // 2. Alice joins (window A) and answers correctly -> score > 0
  const winA = await connectSocket();
  ack = await emitAck(winA, "player:join", { pin, displayName: "Alice" });
  check("player:join ok (Alice)", ack.ok === true, ack);
  const aliceId = ack.participantId;
  // The server ROTATES the reconnect token on every rejoin: always use the
  // latest one returned by the last ack (the previous one is revoked).
  let token = ack.reconnectToken;

  const showP = waitForEvent(winA, "state", 8000, (s) => s.phase === "show");
  ack = await emitAck(host, "host:start");
  check("host:start ok", ack.ok === true, ack);
  const st = await showP;
  ack = await emitAck(winA, "player:answer", { slideId: st.slide.id, payload: { optionIndex: 1 } });
  check("Alice correct answer accepted", ack.ok === true, ack);
  // Score is computed server-side at reveal (correctness + speed bonus).
  ack = await emitAck(host, "host:reveal");
  check("host:reveal ok (score computed)", ack.ok === true, ack);
  await new Promise((res) => setTimeout(res, 500));

  // 3. same session ID from a second window (multi-tab): rejoin, both sockets live
  const winB = await connectSocket();
  ack = await emitAck(winB, "player:rejoin", { reconnectToken: token });
  check("second window rejoins with the SAME session ID (no new pseudo)", ack.ok === true && ack.participantId === aliceId, ack);
  token = ack.reconnectToken; // rejoin rotates the token
  let roster = await displayRoster(pin);
  check("Alice visible in display roster", roster.some((p) => p.id === aliceId), roster);

  // 4. close window A -> Alice must STAY displayed (window B still connected)
  winA.close();
  await new Promise((res) => setTimeout(res, 500));
  roster = await displayRoster(pin);
  check("after closing one window, Alice is still displayed (other window active)", roster.some((p) => p.id === aliceId), roster);

  // 5. close window B (last socket) -> Alice disappears from display roster...
  winB.close();
  await new Promise((res) => setTimeout(res, 500));
  roster = await displayRoster(pin);
  check("after closing the LAST window, Alice disappears from display roster", !roster.some((p) => p.id === aliceId), roster);

  // ...but the persisted session still has her with her score
  let row = await prisma.participant.findUnique({ where: { id: aliceId } });
  check("DB row kept after full disconnect, score preserved", !!row && row.score > 0 && row.kickedAt === null, row);
  let csv = await csvFor(sessionId, cookie);
  // fields: participants,display_name,score,joined_at,kicked_at
  const aliceCsv1 = csv.split("\r\n").find((l) => l.startsWith("participants,Alice,"))?.split(",");
  check("CSV export still lists Alice with score and empty kicked_at",
    !!aliceCsv1 && Number(aliceCsv1[2]) > 0 && aliceCsv1[4] === "", aliceCsv1);

  // 6. rejoin after disconnect via session ID -> back in the display roster
  const winC = await connectSocket();
  ack = await emitAck(winC, "player:rejoin", { reconnectToken: token });
  check("rejoin after disconnect restores same participant", ack.ok === true && ack.participantId === aliceId && ack.state?.self?.score > 0, ack);
  token = ack.reconnectToken;
  roster = await displayRoster(pin);
  check("rejoined Alice visible again in display roster", roster.some((p) => p.id === aliceId), roster);

  // 7. kick: mark, not delete — kicked on every socket, out of display, in DB/CSV
  const kickedP = waitForEvent(winC, "kicked", 5000).catch(() => null);
  ack = await emitAck(host, "host:kick", { participantId: aliceId });
  check("host:kick ok", ack.ok === true, ack);
  check("kicked player socket receives 'kicked'", (await kickedP) !== null);
  const ansKicked = await emitAck(winC, "player:answer", { slideId: st.slide.id, payload: { optionIndex: 1 } });
  check("kicked player cannot answer (reason kicked)", ansKicked?.ok === false && ansKicked?.reason === "kicked", ansKicked);
  roster = await displayRoster(pin);
  check("kicked player disappears from display roster", !roster.some((p) => p.id === aliceId), roster);
  row = await prisma.participant.findUnique({ where: { id: aliceId } });
  check("kick does NOT delete the DB row (kickedAt stamped)", !!row && row.kickedAt !== null && row.score > 0, row);
  csv = await csvFor(sessionId, cookie);
  const aliceCsv2 = csv.split("\r\n").find((l) => l.startsWith("participants,Alice,"))?.split(",");
  check("CSV keeps kicked player with kicked_at timestamp",
    !!aliceCsv2 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(aliceCsv2[4] ?? ""), aliceCsv2);

  // 8. kicked player rejoins via session ID -> mark cleared, back in roster.
  // The rejoin ROTATES the token: the previous one must be revoked.
  const prevToken = token;
  const winD = await connectSocket();
  ack = await emitAck(winD, "player:rejoin", { reconnectToken: token });
  check("kicked player CAN rejoin via session ID (same participant, score kept)", ack.ok === true && ack.participantId === aliceId && ack.state?.self?.score > 0, ack);
  token = ack.reconnectToken;
  check("rejoin rotates the token", token !== prevToken, { prevToken, token });
  const staleSocket = await connectSocket();
  const staleAck = await emitAck(staleSocket, "player:rejoin", { reconnectToken: prevToken });
  check("OLD token is revoked after rotation (rejoin rejected)", staleAck?.ok === false, staleAck);
  staleSocket.close();
  row = await prisma.participant.findUnique({ where: { id: aliceId } });
  check("rejoin audited in DB (rejoinCount > 0, lastRejoinAt set)", !!row && row.rejoinCount > 0 && row.lastRejoinAt !== null, row && { rejoinCount: row.rejoinCount, lastRejoinAt: row.lastRejoinAt });
  roster = await displayRoster(pin);
  check("re-kicked-then-rejoined Alice visible again", roster.some((p) => p.id === aliceId), roster);
  row = await prisma.participant.findUnique({ where: { id: aliceId } });
  check("rejoin clears kickedAt in DB", !!row && row.kickedAt === null, row);
  csv = await csvFor(sessionId, cookie);
  const aliceCsv3 = csv.split("\r\n").find((l) => l.startsWith("participants,Alice,"))?.split(",");
  check("CSV kicked_at empty again after rejoin", !!aliceCsv3 && aliceCsv3[4] === "", aliceCsv3);

  // 9. kick -> rejoin from a NEW socket: the OLD socket (winC, kicked in step
  // 7, still connected at TCP level) must NOT be re-authorized. Advance to the
  // next QUIZ slide (addSlide auto-inserts a leaderboard after each quiz, so
  // slide index 1 is a leaderboard, not the second quiz).
  // Attach the waiter ONCE, then hop host:next until a quiz slide is shown
  // (the waiter must not be re-attached per hop, and awaiting it inside the
  // loop would deadlock before the next hop is emitted).
  const showQuizP = waitForEvent(
    winD, "state", 20000,
    (s) => s.phase === "show" && s.slide?.type === "pickanswer" && s.slideIndex !== 0,
  );
  for (let hop = 0; hop < 4; hop++) {
    ack = await emitAck(host, "host:next");
    if (hop === 0) check("host:next ok (leaves the revealed quiz)", ack.ok === true, ack);
    const reached = await Promise.race([
      showQuizP.then(() => true),
      new Promise((r) => setTimeout(() => r(false), 800)),
    ]);
    if (reached) break;
  }
  const st2 = await showQuizP;
  check("reached a quiz slide in show phase", st2?.slide?.type === "pickanswer", st2?.slide);
  const staleAns = await emitAck(winC, "player:answer", { slideId: st2.slide.id, payload: { optionIndex: 1 } });
  check("STALE socket (kicked, then rejoin from another window) cannot answer",
    staleAns?.ok === false && staleAns?.reason === "kicked", staleAns);
  const staleReact = await emitAck(winC, "player:react", { type: "thumbsup" });
  check("STALE socket cannot react either",
    staleReact?.ok === false && staleReact?.reason === "kicked", staleReact);
  const freshAns = await emitAck(winD, "player:answer", { slideId: st2.slide.id, payload: { optionIndex: 1 } });
  check("the NEW socket (winD) can still answer", freshAns?.ok === true, freshAns);

  ack = await emitAck(host, "host:end");
  check("host:end ok", ack.ok === true, ack);

  host.close(); winC.close(); winD.close();
  const failed = results.filter(([, ok]) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error("SMOKE ERROR", e); process.exit(1); });
