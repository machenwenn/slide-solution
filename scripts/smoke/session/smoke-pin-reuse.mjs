// Smoke test: PIN reuse after ended sessions + engine flow + historical metadata.
// Usage: start the app (e.g. `PORT=3002 pnpm --filter @slide-solution/web dev`),
// then: `SMOKE_URL=http://localhost:3002 node scripts/smoke-pin-reuse.mjs`
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { contractPayload, rememberContractState } from "../../socket-contract.mjs";

const require = createRequire(new URL("../../../apps/web/server.mts", import.meta.url));
const { io } = require("socket.io-client");
const { PrismaClient } = createRequire(new URL("../../../package.json", import.meta.url))("@prisma/client");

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
    const acknowledge = (ack) => resolve(rememberContractState(socket, ack));
    const outgoing = contractPayload(socket, event, payload);
    if (outgoing === undefined) socket.emit(event, acknowledge);
    else socket.emit(event, outgoing, acknowledge);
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
  // 0. partial unique index exists in the DB
  const idx = await prisma.$queryRawUnsafe(
    `SELECT indexdef FROM pg_indexes WHERE indexname = 'GameSession_pin_active_unique'`,
  );
  check("partial unique index GameSession_pin_active_unique exists (status <> 'ended')",
    idx.length === 1 && idx[0].indexdef.includes("status"),
    idx);

  // 1. user + deck + quiz slide via tRPC
  const email = `smoke-pin-${Date.now()}@example.com`;
  let r = await register(email);
  const cookie = r.cookie;
  const userId = r.data?.user?.id;
  check("auth.register", r.data?.user?.email === email, r.error);
  r = await trpc("decks.create", { title: "PIN reuse deck" }, cookie);
  const deckId = r.data?.id;
  r = await trpc("decks.addSlide", { id: deckId, type: "pickanswer", structureVersion: await structureVersion(cookie, deckId), operationKey: randomUUID() }, cookie);
  const slideId = r.data?.id;
  r = await trpc("decks.updateSlide", {
    deckId, slideId, version: 0,
    data: { type: "pickanswer", title: "Q", question: "2+2?", options: ["3", "4"], correctIndex: 1 },
    timerSeconds: 30,
  }, cookie);
  check("deck with one quiz slide ready", !!deckId && !!slideId && !r.error, r.error);

  // 2. prove partial-index semantics at DB level: an ended session occupies
  // pin 999999; a NEW ACTIVE session may take the same pin, but two active
  // sessions may not share one.
  await prisma.gameSession.create({ data: { deckId, hostId: userId, pin: "999999", status: "ended", endedAt: new Date() } });
  let reuseOk = true, dupRejected = false;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "GameSession" ("id", "deckId", "hostId", "pin", "status") VALUES ('smoke-act-1', '${deckId}', '${userId}', '999999', 'lobby')`,
    );
  } catch { reuseOk = false; }
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "GameSession" ("id", "deckId", "hostId", "pin", "status") VALUES ('smoke-act-2', '${deckId}', '${userId}', '999999', 'lobby')`,
    );
  } catch { dupRejected = true; }
  await prisma.$executeRawUnsafe(`DELETE FROM "GameSession" WHERE "id" IN ('smoke-act-1','smoke-act-2')`);
  check("active session CAN reuse the PIN of an ended session", reuseOk);
  check("two ACTIVE sessions with the same PIN are still rejected", dupRejected);

  // 3. create a new session through the API (random PIN; creation must succeed)
  r = await trpc("sessions.create", await sessionCreateInput(cookie, deckId), cookie);
  const pin = r.data?.pin;
  const sessionId = r.data.sessionId;
  // The room is loaded lazily. Edit the source before the first handshake.
  await prisma.deck.update({ where: { id: deckId }, data: { title: "Changed deck" } });
  await prisma.slide.update({ where: { id: slideId }, data: { timerSeconds: 120 } });
  check("sessions.create succeeds with occupied PIN history", !!pin && !r.error, r.error);

  // Simulate a deck transfer after launch. The session host must not change.
  const other = await register("transfer-" + Date.now() + "@example.com");
  const ownerId = other.data?.user?.id;
  if (!ownerId || !other.cookie) throw new Error("Missing second account");
  await prisma.deck.update({ where: { id: deckId }, data: { ownerId } });
  const input = encodeURIComponent(JSON.stringify({ "0": { json: { sessionId } } }));
  for (const endpoint of ["sessions.getById", "sessions.exportCsv"]) {
    const url = BASE + "/api/trpc/" + endpoint + "?batch=1&input=" + input;
    const allowed = await fetch(url, { headers: { cookie } });
    const denied = await fetch(url, { headers: { cookie: other.cookie } });
    check(endpoint + " allows original host", allowed.status === 200, allowed.status);
    check(endpoint + " hides session from new deck owner", denied.status === 404, denied.status);
  }
  const nonHost = await connectSocket({ cookie: other.cookie });
  const deniedHello = await emitAck(nonHost, "host:hello", { pin });
  check("new deck owner cannot host", deniedHello.reason === "not_owner", deniedHello);
  nonHost.disconnect();

  // 4. engine flow on the reused PIN: host hello, join, start, answer, next
  const host = await connectSocket({ cookie });
  let ack = await emitAck(host, "host:hello", { pin });
  check("host:hello ok on reused PIN", ack.ok === true, ack);

  const alice = await connectSocket();
  ack = await emitAck(alice, "player:join", { pin, displayName: "Alice" });
  check("player:join ok (Alice)", ack.ok === true, ack);

  const showP = waitForEvent(alice, "state", 8000, (s) => s.phase === "show");
  ack = await emitAck(host, "host:start");
  check("host:start ok", ack.ok === true, ack);
  const st = await showP;
  check("phase reaches show", st.phase === "show");
  ack = await emitAck(alice, "player:answer", { slideId: st.slide.id, payload: { optionIndex: 1 } });
  check("player:answer ok", ack.ok === true, ack);
  ack = await emitAck(host, "host:next");
  check("host:next ok", ack.ok === true, ack);

  // 5. Historical kickedAt does not prevent rejoin or get cleared by it.
  const bob = await connectSocket();
  ack = await emitAck(bob, "player:join", { pin, displayName: "Bob" });
  const bobId = ack.participantId;
  const bobToken = ack.reconnectToken;
  check("player:join ok (Bob)", ack.ok === true, ack);
  const historicalKick = new Date("2026-01-01T00:00:00.000Z");
  await prisma.participant.update({ where: { id: bobId }, data: { kickedAt: historicalKick } });
  const bob2 = await connectSocket();
  ack = await emitAck(bob2, "player:rejoin", { pin, reconnectToken: bobToken });
  check("player with historical kickedAt can rejoin", ack.ok === true && ack.participantId === bobId, ack);
  const bobRow = await prisma.participant.findUnique({ where: { id: bobId } });
  check("rejoin preserves historical kickedAt", bobRow?.kickedAt?.getTime() === historicalKick.getTime(), bobRow);

  ack = await emitAck(host, "host:end");
  check("host:end ok", ack.ok === true, ack);

  // 6. Ended session: join rejected, PIN freed for reuse at DB level
  const late = await connectSocket();
  ack = await emitAck(late, "player:join", { pin, displayName: "Late" });
  check("join rejected after session ended", ack.ok === false, ack);
  let freed = true;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "GameSession" ("id", "deckId", "hostId", "pin", "status") VALUES ('smoke-act-3', '${deckId}', '${userId}', '${pin}', 'lobby')`,
    );
    await prisma.$executeRawUnsafe(`DELETE FROM "GameSession" WHERE "id" = 'smoke-act-3'`);
  } catch { freed = false; }
  check("PIN of the ended session is reusable again (partial index)", freed);

  async function exportHistory() {
    const response = await fetch(BASE + "/api/trpc/sessions.exportCsv?batch=1&input=" + input, { headers: { cookie } });
    const csv = (await response.json())[0].result.data.json.csv;
    // Only the export timestamp changes between downloads.
    return csv.replace(/^session,exported_at,[^\r\n]+/m, "session,exported_at,");
  }
  const before = await exportHistory();
  check("CSV keeps launch title", before.includes("PIN reuse deck"));
  const original = await prisma.sessionSlide.findUniqueOrThrow({ where: { sessionId_id: { sessionId, id: slideId } } });
  check("timer frozen at launch", original.timerSeconds === 30);
  const deniedDelete = await trpc("decks.delete", { id: deckId }, cookie);
  check("former owner cannot delete deck", !!deniedDelete.error);
  const removed = await trpc("decks.delete", { id: deckId }, other.cookie);
  check("current owner can delete deck", !removed.error, removed.error);
  const history = await prisma.gameSession.findUniqueOrThrow({
    where: { id: sessionId }, include: { slides: true, participants: { include: { answers: true } } },
  });
  check("session survives source deletion", history.deckId === null && history.slides.some((s) => s.id === slideId));
  check("answer survives source deletion", history.participants.some((p) => p.answers.some((a) => a.slideId === slideId)));
  check("export unchanged after deletion", (await exportHistory()) === before);

  host.close(); alice.close(); bob.close(); bob2.close(); late.close();
  const failed = results.filter(([, ok]) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error("SMOKE ERROR", e); process.exit(1); });
