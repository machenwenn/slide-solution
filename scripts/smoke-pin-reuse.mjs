// Smoke test: PIN reuse after ended sessions + engine flow + kick/ban.
// Usage: start the app (e.g. `PORT=3002 pnpm --filter @slide-solution/web dev`),
// then: `SMOKE_URL=http://localhost:3002 node scripts/smoke-pin-reuse.mjs`
import { createRequire } from "node:module";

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
  let r = await trpc("auth.register", { email, password: "password123" });
  const cookie = r.cookie;
  check("auth.register", r.data?.user?.email === email);
  r = await trpc("decks.create", { title: "PIN reuse deck" }, cookie);
  const deckId = r.data?.id;
  r = await trpc("decks.addSlide", { id: deckId, type: "quiz" }, cookie);
  const slideId = r.data?.id;
  r = await trpc("decks.updateSlide", {
    deckId, slideId,
    data: { type: "quiz", title: "Q", question: "2+2?", options: ["3", "4"], correctIndex: 1 },
    timerSeconds: 30,
  }, cookie);
  check("deck with one quiz slide ready", !!deckId && !!slideId && !r.error, r.error);

  // 2. prove partial-index semantics at DB level: an ended session occupies
  // pin 999999; a NEW ACTIVE session may take the same pin, but two active
  // sessions may not share one.
  await prisma.gameSession.create({ data: { deckId, pin: "999999", status: "ended", endedAt: new Date() } });
  let reuseOk = true, dupRejected = false;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "GameSession" ("id", "deckId", "pin", "status") VALUES ('smoke-act-1', '${deckId}', '999999', 'lobby')`,
    );
  } catch { reuseOk = false; }
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "GameSession" ("id", "deckId", "pin", "status") VALUES ('smoke-act-2', '${deckId}', '999999', 'lobby')`,
    );
  } catch { dupRejected = true; }
  await prisma.$executeRawUnsafe(`DELETE FROM "GameSession" WHERE "id" IN ('smoke-act-1','smoke-act-2')`);
  check("active session CAN reuse the PIN of an ended session", reuseOk);
  check("two ACTIVE sessions with the same PIN are still rejected", dupRejected);

  // 3. create a new session through the API (random PIN; creation must succeed)
  r = await trpc("sessions.create", { deckId }, cookie);
  const pin = r.data?.pin;
  check("sessions.create succeeds with occupied PIN history", !!pin && !r.error, r.error);

  // 4. engine flow on the reused PIN: host hello, join, start, answer, next
  const host = await connectSocket({ cookie });
  let ack = await emitAck(host, "host:hello", { pin });
  check("host:hello ok on reused PIN", ack.ok === true, ack);

  const alice = await connectSocket();
  ack = await emitAck(alice, "player:join", { pin, displayName: "Alice" });
  check("player:join ok (Alice)", ack.ok === true, ack);
  const aliceId = ack.participantId;

  const showP = waitForEvent(alice, "state", 8000, (s) => s.phase === "show");
  ack = await emitAck(host, "host:start");
  check("host:start ok", ack.ok === true, ack);
  const st = await showP;
  check("phase reaches show", st.phase === "show");
  ack = await emitAck(alice, "player:answer", { slideId: st.slide.id, payload: { optionIndex: 1 } });
  check("player:answer ok", ack.ok === true, ack);
  ack = await emitAck(host, "host:next");
  check("host:next ok", ack.ok === true, ack);

  // 5. kick: Bob is removed but may rejoin
  const bob = await connectSocket();
  ack = await emitAck(bob, "player:join", { pin, displayName: "Bob" });
  const bobId = ack.participantId;
  check("player:join ok (Bob)", ack.ok === true, ack);
  const kickedP = waitForEvent(bob, "kicked", 5000).catch(() => null);
  ack = await emitAck(host, "host:kick", { participantId: bobId });
  check("host:kick ok", ack.ok === true, ack);
  check("kicked player socket receives 'kicked'", (await kickedP) !== null);
  const bob2 = await connectSocket();
  ack = await emitAck(bob2, "player:join", { pin, displayName: "Bob" });
  check("kicked player CAN rejoin (kick is not a ban)", ack.ok === true, ack);
  const bob2Id = ack.participantId;

  // 6. ban: Troll is removed and cannot rejoin, even normalized differently
  const troll = await connectSocket();
  ack = await emitAck(troll, "player:join", { pin, displayName: "Troll" });
  const trollId = ack.participantId;
  check("player:join ok (Troll)", ack.ok === true, ack);
  const kickedP2 = waitForEvent(troll, "kicked", 5000).catch(() => null);
  ack = await emitAck(host, "host:ban", { participantId: trollId });
  check("host:ban ok", ack.ok === true, ack);
  check("banned player socket receives 'kicked'", (await kickedP2) !== null);
  const troll2 = await connectSocket();
  ack = await emitAck(troll2, "player:join", { pin, displayName: "  TROLL " });
  check("banned name CANNOT rejoin (normalized match -> 'banned')", ack.ok === false && ack.reason === "banned", ack);

  // 7. a non-host socket cannot kick
  ack = await emitAck(bob2, "host:kick", { participantId: aliceId });
  check("player socket cannot host:kick (forbidden)", ack.ok === false && ack.reason === "forbidden", ack);

  ack = await emitAck(host, "host:end");
  check("host:end ok", ack.ok === true, ack);

  // 8. ended session: join rejected, PIN freed for reuse at DB level
  const late = await connectSocket();
  ack = await emitAck(late, "player:join", { pin, displayName: "Late" });
  check("join rejected after session ended", ack.ok === false, ack);
  let freed = true;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "GameSession" ("id", "deckId", "pin", "status") VALUES ('smoke-act-3', '${deckId}', '${pin}', 'lobby')`,
    );
    await prisma.$executeRawUnsafe(`DELETE FROM "GameSession" WHERE "id" = 'smoke-act-3'`);
  } catch { freed = false; }
  check("PIN of the ended session is reusable again (partial index)", freed);

  host.close(); alice.close(); bob.close(); bob2.close(); troll.close(); troll2.close(); late.close();
  const failed = results.filter(([, ok]) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error("SMOKE ERROR", e); process.exit(1); });
