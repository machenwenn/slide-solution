// Smoke test: cross-tab concurrency (reliability spec commit 3).
// Runs against a real migrated PostgreSQL (CI integration job):
// Usage: start the app, then `SMOKE_URL=http://localhost:3001 node scripts/smoke-concurrency.mjs`
//
// Verifies: conditional writes return the version THEY produced (atomic
// UPDATE ... RETURNING, no independent re-read), a stale version is refused
// with CONFLICT, two tabs writing with the same version see exactly one
// success, structural operations (add, delete, move) are guarded by the
// deck structure token incremented in the same transaction, and private
// notes survive data conflicts (and inversely).
import { createRequire } from "node:module";

const require = createRequire(new URL("../package.json", import.meta.url));
const { PrismaClient } = require("@prisma/client");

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
function isConflict(r) {
  return r.status === 409 || r.error?.data?.code === "CONFLICT";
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
  const email = `smoke-concurrency-${Date.now()}@example.com`;
  let r = await register(email);
  const cookie = r.cookie;
  check("host registered", r.data?.user?.email === email, r.error);

  r = await trpc("decks.create", { title: "Concurrency deck" }, cookie);
  const deckId = r.data?.id;
  check("decks.create", !!deckId);

  // Three content slides (no auto leaderboard) for move/delete scenarios.
  const slideIds = [];
  for (let i = 0; i < 3; i++) {
    const g = await trpcQuery("decks.get", { id: deckId }, cookie);
    r = await trpc(
      "decks.addSlide",
      { id: deckId, type: "content", structureVersion: g.data?.structureVersion ?? 0 },
      cookie,
    );
    slideIds.push(r.data?.id);
  }
  check("three slides created", slideIds.every(Boolean), slideIds);

  let g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check("decks.get exposes structureVersion", typeof g.data?.structureVersion === "number", g.data?.structureVersion);
  check("structureVersion after 3 adds", g.data?.structureVersion === 3, g.data?.structureVersion);
  const [s1, s2, s3] = g.data.slides.map((s) => s.id);
  const v0 = g.data.slides[0].version;

  // 1. Two tabs write the SAME slide with the SAME version concurrently:
  //    exactly one succeeds; the loser gets CONFLICT.
  const dataA = { type: "content", title: "A", body: "from tab A" };
  const dataB = { type: "content", title: "B", body: "from tab B" };
  const [ra, rb] = await Promise.all([
    trpc("decks.updateSlide", { deckId, slideId: s1, data: dataA, timerSeconds: 30, version: v0 }, cookie),
    trpc("decks.updateSlide", { deckId, slideId: s1, data: dataB, timerSeconds: 30, version: v0 }, cookie),
  ]);
  const outcomes = [ra, rb].map((x) => (isConflict(x) ? "conflict" : x.data ? "ok" : "other"));
  check("same-version concurrent writes: exactly one succeeds", outcomes.filter((o) => o === "ok").length === 1, outcomes);
  check("same-version concurrent writes: loser is CONFLICT", outcomes.filter((o) => o === "conflict").length === 1, outcomes);

  // 2. The winner's response carries the version IT produced and its data
  //    (atomic return), and the database agrees.
  const winner = ra.data ? ra : rb;
  const winnerData = ra.data ? dataA : dataB;
  check("winner response version is the one it produced", winner.data?.version === v0 + 1, winner.data);
  check("winner response data is its own write", winner.data?.data?.body === winnerData.body, winner.data?.data);
  const dbSlide = await prisma.slide.findUnique({ where: { id: s1 } });
  check("database matches the winner", dbSlide?.version === v0 + 1 && dbSlide?.data?.body === winnerData.body, dbSlide);

  // 3. A stale version is refused and changes nothing.
  r = await trpc("decks.updateSlide", { deckId, slideId: s1, data: dataA, timerSeconds: 30, version: v0 }, cookie);
  check("stale version refused with CONFLICT", isConflict(r), { status: r.status, error: r.error });
  const dbAfterStale = await prisma.slide.findUnique({ where: { id: s1 } });
  check("stale write changed nothing", dbAfterStale?.version === v0 + 1 && dbAfterStale?.data?.body === winnerData.body, dbAfterStale);

  // 4. Private notes are independent: a note conflict does not touch data,
  //    a data conflict does not touch the note, and a valid note write
  //    followed by a valid data write preserves the note.
  const noteV = (await prisma.slide.findUnique({ where: { id: s2 } })).version;
  r = await trpc("decks.updateSpeakerNote", { deckId, slideId: s2, note: "private note", version: noteV }, cookie);
  check("valid note write succeeds", r.data?.speakerNotes === "private note", r);
  const noteV2 = r.data?.version;
  r = await trpc("decks.updateSpeakerNote", { deckId, slideId: s2, note: "stale note", version: noteV }, cookie);
  check("stale note write refused with CONFLICT", isConflict(r), r.error);
  let dbS2 = await prisma.slide.findUnique({ where: { id: s2 } });
  check("note conflict preserved the stored note", dbS2?.speakerNotes === "private note", dbS2?.speakerNotes);
  r = await trpc(
    "decks.updateSlide",
    { deckId, slideId: s2, data: { type: "content", title: "T2", body: "data after note" }, timerSeconds: 20, version: noteV2 },
    cookie,
  );
  check("data write after note succeeds", !!r.data, r.error);
  dbS2 = await prisma.slide.findUnique({ where: { id: s2 } });
  check("data write preserved the private note", dbS2?.speakerNotes === "private note", dbS2?.speakerNotes);
  r = await trpc("decks.updateSpeakerNote", { deckId, slideId: s2, note: "stale again", version: noteV2 }, cookie);
  check("data write invalidated the note version (conflict on stale note)", isConflict(r), r.error);
  dbS2 = await prisma.slide.findUnique({ where: { id: s2 } });
  check("note conflict preserved the data", dbS2?.data?.body === "data after note", dbS2?.data);

  // 5. Concurrent moves with the same structure token: exactly one succeeds.
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  const sv = g.data.structureVersion;
  const [m1, m2] = await Promise.all([
    trpc("decks.moveSlide", { deckId, slideId: s1, toIndex: 2, structureVersion: sv }, cookie),
    trpc("decks.moveSlide", { deckId, slideId: s3, toIndex: 0, structureVersion: sv }, cookie),
  ]);
  const moveOutcomes = [m1, m2].map((x) => (isConflict(x) ? "conflict" : x.data ? "ok" : "other"));
  check("concurrent moves: exactly one succeeds", moveOutcomes.filter((o) => o === "ok").length === 1, moveOutcomes);
  check("concurrent moves: loser is CONFLICT", moveOutcomes.filter((o) => o === "conflict").length === 1, moveOutcomes);
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check("structure token incremented exactly once", g.data.structureVersion === sv + 1, g.data.structureVersion);
  const positions = g.data.slides.map((s) => s.position);
  check("positions remain a collision-free 0..n-1", JSON.stringify(positions) === JSON.stringify([0, 1, 2]), positions);

  // 6. Concurrent deletes with the same (now current) token: one succeeds.
  const svNow = g.data.structureVersion;
  const [d1, d2] = await Promise.all([
    trpc("decks.deleteSlide", { deckId, slideId: s2, structureVersion: svNow }, cookie),
    trpc("decks.deleteSlide", { deckId, slideId: s3, structureVersion: svNow }, cookie),
  ]);
  const delOutcomes = [d1, d2].map((x) => (isConflict(x) ? "conflict" : x.data ? "ok" : "other"));
  check("concurrent deletes: exactly one succeeds", delOutcomes.filter((o) => o === "ok").length === 1, delOutcomes);
  check("concurrent deletes: loser is CONFLICT", delOutcomes.filter((o) => o === "conflict").length === 1, delOutcomes);
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check("one slide deleted, token incremented once", g.data.slides.length === 2 && g.data.structureVersion === svNow + 1, {
    slides: g.data.slides.length,
    sv: g.data.structureVersion,
  });

  // 7. Concurrent adds with the same token: one succeeds.
  const svBeforeAdds = g.data.structureVersion;
  const [a1, a2] = await Promise.all([
    trpc("decks.addSlide", { id: deckId, type: "content", structureVersion: svBeforeAdds }, cookie),
    trpc("decks.addSlide", { id: deckId, type: "content", structureVersion: svBeforeAdds }, cookie),
  ]);
  const addOutcomes = [a1, a2].map((x) => (isConflict(x) ? "conflict" : x.data ? "ok" : "other"));
  check("concurrent adds: exactly one succeeds", addOutcomes.filter((o) => o === "ok").length === 1, addOutcomes);
  check("concurrent adds: loser is CONFLICT", addOutcomes.filter((o) => o === "conflict").length === 1, addOutcomes);

  // 8. Rename uses the deck content version atomically: same-version
  //    concurrent renames see exactly one success.
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  const deckV = g.data.version;
  const [r1, r2] = await Promise.all([
    trpc("decks.rename", { id: deckId, title: "Title A", version: deckV }, cookie),
    trpc("decks.rename", { id: deckId, title: "Title B", version: deckV }, cookie),
  ]);
  const renameOutcomes = [r1, r2].map((x) => (isConflict(x) ? "conflict" : x.data ? "ok" : "other"));
  check("concurrent renames: exactly one succeeds", renameOutcomes.filter((o) => o === "ok").length === 1, renameOutcomes);
  const winnerRename = r1.data ? r1 : r2;
  check("rename response carries its own version", winnerRename.data?.version === deckV + 1, winnerRename.data);

  // 9. Session creation verifies the flushed versions under row locks, in
  //    the same transaction as the frozen snapshot.
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  const buildInput = (overrides = {}) => ({
    deckId,
    deckVersion: g.data.version,
    structureVersion: g.data.structureVersion,
    slideVersions: Object.fromEntries(g.data.slides.map((s) => [s.id, s.version])),
    ...overrides,
  });
  const sessionsBefore = await prisma.gameSession.count({ where: { deckId } });
  r = await trpc("sessions.create", buildInput({ deckVersion: g.data.version - 1 }), cookie);
  check("stale deck version refuses session creation", isConflict(r), r.error);
  check(
    "no session row created on refusal",
    (await prisma.gameSession.count({ where: { deckId } })) === sessionsBefore,
  );
  const firstSlideId = g.data.slides[0].id;
  const staleSlideVersions = { ...buildInput().slideVersions, [firstSlideId]: 999 };
  r = await trpc("sessions.create", buildInput({ slideVersions: staleSlideVersions }), cookie);
  check("stale slide version refuses session creation", isConflict(r), r.error);
  check(
    "still no session row after slide-version refusal",
    (await prisma.gameSession.count({ where: { deckId } })) === sessionsBefore,
  );
  // Correct versions: the session is created and the frozen snapshot matches.
  r = await trpc("sessions.create", buildInput(), cookie);
  check("session created from the validated revision", !!r.data?.pin, r.error);
  const sessionRow = await prisma.gameSession.findUnique({
    where: { id: r.data?.sessionId },
    include: { slides: { orderBy: { position: "asc" } } },
  });
  check(
    "snapshot order matches the deck",
    JSON.stringify(sessionRow?.slides.map((s) => s.id)) ===
      JSON.stringify(g.data.slides.map((s) => s.id)),
    sessionRow?.slides.map((s) => s.id),
  );
  // Later deck edits do not change the launched snapshot.
  const snapBody = sessionRow?.slides[0]?.data?.body;
  await trpc(
    "decks.updateSlide",
    {
      deckId,
      slideId: firstSlideId,
      data: { type: "content", title: "T", body: "edited after launch" },
      timerSeconds: 30,
      version: g.data.slides[0].version,
    },
    cookie,
  );
  const sessionRowAfter = await prisma.gameSession.findUnique({
    where: { id: r.data?.sessionId },
    include: { slides: true },
  });
  check(
    "launched snapshot is frozen against later deck edits",
    sessionRowAfter?.slides.find((s) => s.id === firstSlideId)?.data?.body === snapBody,
    sessionRowAfter?.slides.find((s) => s.id === firstSlideId)?.data,
  );

  // 10. restoreSlide (undo of a deletion): full content, position and note
  //     restored under the structure token; rights verified; launched
  //     session snapshots untouched.
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  const svRestore = g.data.structureVersion;
  const target = g.data.slides[0];
  const restoreInput = {
    deckId,
    structureVersion: svRestore,
    position: 1,
    type: target.type,
    data: target.data,
    timerSeconds: target.timerSeconds,
    speakerNotes: "restored private note",
  };
  // Stale token refused.
  r = await trpc("decks.restoreSlide", { ...restoreInput, structureVersion: svRestore - 1 }, cookie);
  check("restore with a stale structure token is refused", isConflict(r), r.error);
  // Non-owner refused.
  const other = await register(`smoke-concurrency-other-${Date.now()}@example.com`);
  r = await trpc("decks.restoreSlide", restoreInput, other.cookie);
  check("restore by a non-owner is refused", r.status === 404 || r.error?.data?.code === "NOT_FOUND", r.error);
  // Valid restore in the middle: content, note and position come back.
  const countBefore = g.data.slides.length;
  r = await trpc("decks.restoreSlide", restoreInput, cookie);
  check("restore succeeds with a fresh token", !!r.data?.id, r.error);
  const restoredId = r.data?.id;
  check(
    "restored slide carries content, duration and private note",
    r.data?.data?.body === target.data?.body &&
      r.data?.timerSeconds === target.timerSeconds &&
      r.data?.speakerNotes === "restored private note",
    r.data,
  );
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check("restore increments the structure token once", g.data.structureVersion === svRestore + 1, g.data.structureVersion);
  check("restore inserts at the requested position", g.data.slides.length === countBefore + 1 && g.data.slides[1]?.id === restoredId, g.data.slides.map((s) => s.id));
  check(
    "positions remain a collision-free 0..n-1 after restore",
    JSON.stringify(g.data.slides.map((s) => s.position)) ===
      JSON.stringify(g.data.slides.map((_, i) => i)),
    g.data.slides.map((s) => s.position),
  );
  // The launched session's frozen copies are untouched by the restore.
  const sessionSlidesAfter = await prisma.sessionSlide.findMany({
    where: { sessionId: sessionRow?.id },
    orderBy: { position: "asc" },
  });
  check(
    "launched session copies are untouched by a restore",
    JSON.stringify(sessionSlidesAfter.map((s) => s.id)) ===
      JSON.stringify(sessionRow?.slides.map((s) => s.id)),
    sessionSlidesAfter.map((s) => s.id),
  );

  await prisma.$disconnect();
  const failed = results.filter(([, ok]) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
