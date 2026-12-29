// Smoke test: private speaker notes and historical privacy guarantees.
// Runs against a real migrated PostgreSQL (CI integration job):
// Usage: start the app, then `SMOKE_URL=http://localhost:3001 node scripts/smoke-notes.mjs`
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
async function trpc(path, input, cookie) {
  const res = await fetch(`${BASE}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ "0": { json: input } }),
  });
  const setCookie = res.headers.get("set-cookie");
  const body = await res.json();
  return {
    status: res.status,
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
const emitAck = (socket, event, payload) =>
  new Promise((resolve) => {
    const acknowledge = (ack) => resolve(rememberContractState(socket, ack));
    const outgoing = contractPayload(socket, event, payload);
    if (outgoing === undefined) socket.emit(event, acknowledge);
    else socket.emit(event, outgoing, acknowledge);
  });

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

const SENTINEL = "NOTE-SENTINEL-7f3a9c\nligne accentuée 第三行";

async function main() {
  // 1. Host A: deck + slide + private note.
  const emailA = `smoke-notes-a-${Date.now()}@example.com`;
  let r = await register(emailA);
  const cookieA = r.cookie;
  check("host A registered", r.data?.user?.email === emailA, r.error);
  r = await trpc("decks.create", { title: "Notes deck" }, cookieA);
  const deckId = r.data?.id;
  r = await trpc("decks.addSlide", { id: deckId, type: "pickanswer", structureVersion: await structureVersion(cookieA, deckId), operationKey: randomUUID() }, cookieA);
  const slideId = r.data?.id;
  check("slide created", !!slideId, r.error);

  r = await trpc("decks.updateSpeakerNote", { deckId, slideId, note: SENTINEL, version: 0 }, cookieA);
  check("owner writes the note (line breaks + CJK preserved)", r.data?.speakerNotes === SENTINEL, r);
  const versionAfterNote = r.data?.version;

  r = await trpc("decks.updateSpeakerNote", { deckId, slideId, note: "x", version: 0 }, cookieA);
  check("stale version is rejected with CONFLICT", r.error?.data?.code === "CONFLICT", r.error);

  // 2. Owner read: decks.get carries the note (owner-only procedure).
  r = await trpcQuery("decks.get", { id: deckId }, cookieA);
  const ownerSlide = (r.data?.slides ?? []).find((s) => s.id === slideId);
  check("decks.get returns the note to the owner", ownerSlide?.speakerNotes === SENTINEL, ownerSlide);

  // 3. Host B: no access anywhere.
  const emailB = `smoke-notes-b-${Date.now()}@example.com`;
  r = await register(emailB);
  const cookieB = r.cookie;
  r = await trpcQuery("decks.get", { id: deckId }, cookieB);
  check("decks.get refused for another account", !!r.error && !r.data, r.data);

  // 4. Launch a session: the note is copied into the frozen snapshot.
  r = await trpc("sessions.create", await sessionCreateInput(cookieA, deckId), cookieA);
  const pin = r.data?.pin;
  const sessionId = r.data?.sessionId;
  check("session created", !!pin && !!sessionId, r.error);
  const sessionRow = await prisma.gameSession.findUnique({ where: { id: sessionId } });
  const snapshot = await prisma.sessionSlide.findUnique({
    where: { sessionId_id: { sessionId: sessionRow.id, id: slideId } },
  });
  check("session snapshot copied the note", snapshot?.speakerNotes === SENTINEL, snapshot);

  // 5. Host-only session read by (sessionId, slideId) pair.
  r = await trpcQuery("sessions.getSpeakerNote", { sessionId, slideId }, cookieA);
  check("host reads the frozen note", r.data?.speakerNotes === SENTINEL, r);
  r = await trpcQuery("sessions.getSpeakerNote", { sessionId, slideId }, cookieB);
  check("getSpeakerNote rejected for another account (session ID is not enough)", !!r.error && !r.data, r.data);

  // 6. getById never carries the note (explicit column selection).
  r = await trpcQuery("sessions.getById", { sessionId }, cookieA);
  const payload = JSON.stringify(r.data ?? {});
  check("getById payload excludes speaker notes", !payload.includes("NOTE-SENTINEL"), payload.slice(0, 200));

  // 7. CSV export excludes the note.
  r = await trpcQuery("sessions.exportCsv", { sessionId }, cookieA);
  check("CSV export excludes speaker notes", !String(r.data?.csv ?? "").includes("NOTE-SENTINEL"));

  // 8. Socket broadcast (host hello state) excludes the note.
  const host = await connectSocket({ cookie: cookieA });
  const ack = await emitAck(host, "host:hello", { pin });
  check("socket state excludes speaker notes", ack?.ok === true && !JSON.stringify(ack).includes("NOTE-SENTINEL"), String(JSON.stringify(ack)).slice(0, 200));
  host.close();

  // 9. Frozen copy: editing the deck note afterwards does not alter the session.
  r = await trpc("decks.updateSpeakerNote", { deckId, slideId, note: "edited later", version: versionAfterNote }, cookieA);
  check("deck note editable after launch", r.data?.speakerNotes === "edited later", r.error);
  r = await trpcQuery("sessions.getSpeakerNote", { sessionId, slideId }, cookieA);
  check("session note stays frozen at launch value", r.data?.speakerNotes === SENTINEL, r.data);

  // 10. Whitespace-only input erases the note (stored null).
  r = await trpc("decks.updateSpeakerNote", { deckId, slideId, note: "   ", version: versionAfterNote + 1 }, cookieA);
  check("whitespace-only note erases (null)", r.data?.speakerNotes === null, r.data);

  // 11. Over-limit note rejected server-side (4000 code points).
  r = await trpc("decks.updateSpeakerNote", { deckId, slideId, note: "😀".repeat(4001), version: versionAfterNote + 2 }, cookieA);
  check("over-limit note rejected (code-point bound)", r.status === 400 && !!r.error, r.status);

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
