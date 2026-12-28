// Smoke test: cross-tab concurrency.
// Runs against a real migrated PostgreSQL (CI integration job):
// Usage: start the app, then `SMOKE_URL=http://localhost:3001 node --import tsx scripts/smoke-concurrency.mjs`
//
// Verifies: conditional writes return the version THEY produced (atomic
// UPDATE ... RETURNING, no independent re-read), a stale version is refused
// with CONFLICT, two tabs writing with the same version see exactly one
// success, structural operations (add, delete, move) are guarded by the
// deck structure token incremented in the same transaction, and private
// notes survive data conflicts (and inversely).
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { contentDataFromGraphic, contentGraphic } from "../packages/shared/src/index.ts";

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

function canonicalContent(title, body) {
  const historical = contentGraphic.createGraphicPreset("title", {
    labels: { title, subtitle: body },
    createId: (role) => `${role}-${randomUUID()}`,
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(historical));
}

async function main() {
  const email = `smoke-concurrency-${Date.now()}@example.com`;
  let r = await register(email);
  const cookie = r.cookie;
  check("host registered", r.data?.user?.email === email, r.error);

  r = await trpc("decks.create", { title: "Concurrency deck" }, cookie);
  const deckId = r.data?.id;
  check("decks.create", !!deckId);
  const canonicalData = canonicalContent("", "");

  // Three content slides (no auto leaderboard) for move/delete scenarios.
  const slideIds = [];
  for (let i = 0; i < 3; i++) {
    const g = await trpcQuery("decks.get", { id: deckId }, cookie);
    r = await trpc(
      "decks.addSlide",
      { id: deckId, type: "content", data: canonicalData, structureVersion: g.data?.structureVersion ?? 0, operationKey: randomUUID() },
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
  const dataA = canonicalContent("A", "from tab A");
  const dataB = canonicalContent("B", "from tab B");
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
    { deckId, slideId: s2, data: canonicalContent("T2", "data after note"), timerSeconds: 20, version: noteV2 },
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
    trpc("decks.moveSlide", { deckId, slideId: s1, toIndex: 2, structureVersion: sv, operationKey: randomUUID() }, cookie),
    trpc("decks.moveSlide", { deckId, slideId: s3, toIndex: 0, structureVersion: sv, operationKey: randomUUID() }, cookie),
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
    trpc("decks.deleteSlide", { deckId, slideId: s2, structureVersion: svNow, operationKey: randomUUID() }, cookie),
    trpc("decks.deleteSlide", { deckId, slideId: s3, structureVersion: svNow, operationKey: randomUUID() }, cookie),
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
    trpc("decks.addSlide", { id: deckId, type: "content", data: canonicalData, structureVersion: svBeforeAdds, operationKey: randomUUID() }, cookie),
    trpc("decks.addSlide", { id: deckId, type: "content", data: canonicalData, structureVersion: svBeforeAdds, operationKey: randomUUID() }, cookie),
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
      data: canonicalContent("T", "edited after launch"),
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
  r = await trpc("decks.restoreSlide", { ...restoreInput, structureVersion: svRestore - 1, operationKey: randomUUID() }, cookie);
  check("restore with a stale structure token is refused", isConflict(r), r.error);
  // Non-owner refused.
  const other = await register(`smoke-concurrency-other-${Date.now()}@example.com`);
  r = await trpc("decks.restoreSlide", { ...restoreInput, operationKey: randomUUID() }, other.cookie);
  check("restore by a non-owner is refused", r.status === 404 || r.error?.data?.code === "NOT_FOUND", r.error);
  // Valid restore in the middle: content, note and position come back.
  const countBefore = g.data.slides.length;
  r = await trpc("decks.restoreSlide", { ...restoreInput, operationKey: randomUUID() }, cookie);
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

  // 11. Idempotent replays: an operation key makes a retried
  //     send replay its original result instead of duplicating the effect,
  //     BEFORE any version check; a key reused for a different request is
  //     refused; the registry never stores note contents.
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  let svIdem = g.data.structureVersion;
  const countIdem = g.data.slides.length;

  // 11a. Same key, same payload, sent twice: one effect, same result, and
    //      the replay succeeds even though the token is now stale.
  const addKey = randomUUID();
  const addInput = { id: deckId, type: "content", data: canonicalData, structureVersion: svIdem, operationKey: addKey };
  const add1 = await trpc("decks.addSlide", addInput, cookie);
  const add2 = await trpc("decks.addSlide", addInput, cookie);
  check(
    "repeated add with the same key returns the original slide",
    !!add1.data?.id && add2.data?.id === add1.data?.id,
    { first: add1.data?.id, second: add2.data?.id, e1: add1.error, e2: add2.error },
  );
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check(
    "repeated add with the same key produces a single effect",
    g.data.slides.length === countIdem + 1 && g.data.structureVersion === svIdem + 1,
    { slides: g.data.slides.length, sv: g.data.structureVersion },
  );
  svIdem = g.data.structureVersion;

  // 11b. The same key with a different payload is refused.
  const reused = await trpc("decks.addSlide", { ...addInput, type: "poll", data: undefined, structureVersion: svIdem }, cookie);
  check(
    "a key reused for a different payload is refused",
    isConflict(reused) && /different request/i.test(reused.error?.message ?? ""),
    reused.error,
  );

  // 11c. Two simultaneous identical sends: exactly one effect, both callers
  //      receive the original result.
  const simulKey = randomUUID();
  const simulInput = { id: deckId, type: "content", data: canonicalData, structureVersion: svIdem, operationKey: simulKey };
  const [sim1, sim2] = await Promise.all([
    trpc("decks.addSlide", simulInput, cookie),
    trpc("decks.addSlide", simulInput, cookie),
  ]);
  check(
    "simultaneous identical sends return the same slide",
    !!sim1.data?.id && sim2.data?.id === sim1.data?.id,
    { first: sim1.data?.id, second: sim2.data?.id, e1: sim1.error, e2: sim2.error },
  );
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check(
    "simultaneous identical sends produce a single effect",
    g.data.slides.length === countIdem + 2 && g.data.structureVersion === svIdem + 1,
    { slides: g.data.slides.length, sv: g.data.structureVersion },
  );
  svIdem = g.data.structureVersion;

  // 11d. A repeated delete of an already-deleted slide replays ok (the claim
  //      runs before the slide lookup) and produces no new effect.
  const delTarget = g.data.slides[g.data.slides.length - 1];
  const delKey = randomUUID();
  const delInput = { deckId, slideId: delTarget.id, structureVersion: svIdem, operationKey: delKey };
  const del1 = await trpc("decks.deleteSlide", delInput, cookie);
  const del2 = await trpc("decks.deleteSlide", delInput, cookie);
  check(
    "repeated delete with the same key replays ok",
    !!del1.data?.ok && !!del2.data?.ok,
    { e1: del1.error, e2: del2.error, s1: del1.status, s2: del2.status },
  );
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check(
    "repeated delete produces a single effect",
    g.data.structureVersion === svIdem + 1 && !g.data.slides.some((s) => s.id === delTarget.id),
    { sv: g.data.structureVersion, ids: g.data.slides.map((s) => s.id) },
  );
  svIdem = g.data.structureVersion;

  // 11e. A repeated move replays ok and produces no new effect.
  const moveTarget = g.data.slides[0];
  const moveKey = randomUUID();
  const moveInput = {
    deckId,
    slideId: moveTarget.id,
    toIndex: g.data.slides.length - 1,
    structureVersion: svIdem,
    operationKey: moveKey,
  };
  const mv1 = await trpc("decks.moveSlide", moveInput, cookie);
  const mv2 = await trpc("decks.moveSlide", moveInput, cookie);
  check("repeated move with the same key replays ok", !!mv1.data?.ok && !!mv2.data?.ok, { e1: mv1.error, e2: mv2.error });
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check(
    "repeated move produces a single effect",
    g.data.structureVersion === svIdem + 1 && g.data.slides[g.data.slides.length - 1]?.id === moveTarget.id,
    { sv: g.data.structureVersion, order: g.data.slides.map((s) => s.id) },
  );
  svIdem = g.data.structureVersion;

  // 11f. A repeated restore returns the original identity and creates no
  //      duplicate row.
  const restoreKey = randomUUID();
  const reInput = {
    deckId,
    structureVersion: svIdem,
    operationKey: restoreKey,
    position: 1,
    type: delTarget.type,
    data: delTarget.data,
    timerSeconds: delTarget.timerSeconds,
    speakerNotes: "idempotent restore note",
  };
  const rs1 = await trpc("decks.restoreSlide", reInput, cookie);
  const rs2 = await trpc("decks.restoreSlide", reInput, cookie);
  check(
    "repeated restore with the same key returns the original slide",
    !!rs1.data?.id && rs2.data?.id === rs1.data?.id,
    { first: rs1.data?.id, second: rs2.data?.id, e1: rs1.error, e2: rs2.error },
  );
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check(
    "repeated restore produces a single effect",
    g.data.structureVersion === svIdem + 1 && g.data.slides.filter((s) => s.id === rs1.data?.id).length === 1,
    { sv: g.data.structureVersion, ids: g.data.slides.map((s) => s.id) },
  );

  // 11g. A key reused for a different operation kind is refused.
  const crossKind = await trpc(
    "decks.deleteSlide",
    { deckId, slideId: rs1.data?.id, structureVersion: g.data.structureVersion, operationKey: addKey },
    cookie,
  );
  check("a key reused for a different operation kind is refused", isConflict(crossKind), crossKind.error);

  // 11h. The registry stores only result ids and a payload hash — never note
  //      contents (private speaker notes stay out of the registry).
  const registryRows = await prisma.structuralOperation.findMany({ where: { deckId } });
  const shapesOk = registryRows.every((row) => {
    if (!row.resultJson) return true;
    const keys = Object.keys(JSON.parse(row.resultJson)).sort().join(",");
    return keys === "slideIds,structureVersion" || keys === "ok";
  });
  check(
    "the idempotency registry stores only operation results, never note contents",
    registryRows.length >= 6 && shapesOk,
    registryRows.map((r) => r.resultJson),
  );
  check(
    "the registry stores only a canonical payload hash",
    registryRows.every((r) => /^[0-9a-f]{64}$/.test(r.payloadHash)),
    registryRows.map((r) => r.payloadHash),
  );

  // 12. Group atomicity: one user action = one business
  //     transaction. addSlide returns the COMPLETE creation result; undo
  //     deletes exactly the created objects; redo restores them together
  //     once; a missing second element refuses the WHOLE operation.
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  let svGroup = g.data.structureVersion;

  // 12a. addSlide returns the complete creation result for a quiz.
  const quizAdd = await trpc("decks.addSlide", {
    id: deckId,
    type: "pickanswer",
    structureVersion: svGroup,
    operationKey: randomUUID(),
  }, cookie);
  check(
    "addSlide returns the complete creation result (main slide, ids, order, content, version)",
    !!quizAdd.data?.id &&
      Array.isArray(quizAdd.data?.createdSlideIds) &&
      quizAdd.data.createdSlideIds.length === 2 &&
      Array.isArray(quizAdd.data?.createdSlides) &&
      quizAdd.data.createdSlides.length === 2 &&
      quizAdd.data.createdSlides[0]?.id === quizAdd.data.id &&
      quizAdd.data.createdSlides[1]?.type === "leaderboard" &&
      quizAdd.data.structureVersion === svGroup + 1,
    quizAdd.data ?? quizAdd.error,
  );
  const [quizId, autoLbId] = quizAdd.data?.createdSlideIds ?? [];
  svGroup = quizAdd.data?.structureVersion ?? svGroup;

  // 12b. A replayed add returns the same complete result (same ids).
  const quizKey = randomUUID();
  const quizInput = { id: deckId, type: "pickanswer", structureVersion: svGroup, operationKey: quizKey };
  const quizFirst = await trpc("decks.addSlide", quizInput, cookie);
  const quizSecond = await trpc("decks.addSlide", quizInput, cookie);
  check(
    "a replayed add returns the same complete result (same ids)",
    !!quizFirst.data?.id &&
      quizSecond.data?.id === quizFirst.data?.id &&
      JSON.stringify(quizSecond.data?.createdSlideIds) === JSON.stringify(quizFirst.data?.createdSlideIds),
    { first: quizFirst.data?.createdSlideIds, second: quizSecond.data?.createdSlideIds },
  );
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  svGroup = g.data.structureVersion;

  // 12c. Group delete removes EXACTLY the created objects, one version
  //      increment; an identical retry replays without a new effect.
  const groupDelKey = randomUUID();
  const groupDelInput = {
    deckId,
    slideIds: [quizId, autoLbId],
    structureVersion: svGroup,
    operationKey: groupDelKey,
  };
  const gd1 = await trpc("decks.deleteSlides", groupDelInput, cookie);
  const gd2 = await trpc("decks.deleteSlides", groupDelInput, cookie);
  check("group delete succeeds and its retry replays ok", !!gd1.data?.ok && !!gd2.data?.ok, { e1: gd1.error, e2: gd2.error });
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check(
    "group delete removes exactly the created objects with one version increment",
    g.data.structureVersion === svGroup + 1 &&
      !g.data.slides.some((s) => s.id === quizId || s.id === autoLbId),
    { sv: g.data.structureVersion, ids: g.data.slides.map((s) => s.id) },
  );
  svGroup = g.data.structureVersion;

  // 12d. All-or-nothing: a missing second element refuses the WHOLE group
  //      delete — no partial state, no version increment.
  const survivor = g.data.slides[0];
  const refused = await trpc("decks.deleteSlides", {
    deckId,
    slideIds: [survivor.id, "missing-slide-id"],
    structureVersion: svGroup,
    operationKey: randomUUID(),
  }, cookie);
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check(
    "a missing second element refuses the whole group delete (all-or-nothing)",
    (refused.status === 404 || refused.error?.data?.code === "NOT_FOUND") &&
      g.data.structureVersion === svGroup &&
      g.data.slides.some((s) => s.id === survivor.id),
    { status: refused.status, error: refused.error, sv: g.data.structureVersion },
  );

  // 12e. Group restore re-creates the members TOGETHER at their expected
  //      positions, ids aligned with the input order; retry replays.
  const members = [
    {
      position: 0,
      type: survivor.type,
      data: survivor.data,
      timerSeconds: survivor.timerSeconds,
      speakerNotes: null,
    },
    {
      position: 1,
      type: survivor.type,
      data: survivor.data,
      timerSeconds: survivor.timerSeconds,
      speakerNotes: null,
    },
  ];
  const groupRestoreKey = randomUUID();
  const groupRestoreInput = {
    deckId,
    structureVersion: svGroup,
    operationKey: groupRestoreKey,
    slides: members,
  };
  const gr1 = await trpc("decks.restoreSlides", groupRestoreInput, cookie);
  const gr2 = await trpc("decks.restoreSlides", groupRestoreInput, cookie);
  check(
    "group restore re-creates the members together with aligned ids",
    !!gr1.data?.createdSlideIds &&
      gr1.data.createdSlideIds.length === 2 &&
      gr1.data.createdSlides?.length === 2 &&
      gr2.data?.createdSlideIds?.[0] === gr1.data.createdSlideIds[0] &&
      gr2.data?.createdSlideIds?.[1] === gr1.data.createdSlideIds[1],
    { first: gr1.data ?? gr1.error, second: gr2.data ?? gr2.error },
  );
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check(
    "group restore increments the version once and inserts at the expected positions",
    g.data.structureVersion === svGroup + 1 &&
      g.data.slides[0]?.id === gr1.data?.createdSlideIds?.[0] &&
      g.data.slides[1]?.id === gr1.data?.createdSlideIds?.[1],
    { sv: g.data.structureVersion, order: g.data.slides.map((s) => s.id) },
  );
  svGroup = g.data.structureVersion;

  // 12f. NO automatic insertion during a restoration: restoring a quiz alone
  //      creates exactly one row (no leaderboard).
  const quizRow = quizFirst.data;
  const countBeforeSolo = g.data.slides.length;
  const soloRestore = await trpc("decks.restoreSlides", {
    deckId,
    structureVersion: svGroup,
    operationKey: randomUUID(),
    slides: [
      {
        position: countBeforeSolo,
        type: "pickanswer",
        data: quizRow?.createdSlides?.[0]?.data ?? quizRow?.data,
        timerSeconds: quizRow?.createdSlides?.[0]?.timerSeconds ?? quizRow?.timerSeconds ?? 30,
        speakerNotes: null,
      },
    ],
  }, cookie);
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check(
    "a restoration never auto-inserts a leaderboard",
    !!soloRestore.data?.createdSlideIds &&
      soloRestore.data.createdSlideIds.length === 1 &&
      soloRestore.data.createdSlides?.[0]?.type === "pickanswer" &&
      g.data.slides.length === countBeforeSolo + 1,
    { created: soloRestore.data?.createdSlideIds, count: g.data.slides.length, error: soloRestore.error },
  );
  svGroup = g.data.structureVersion;

  // 12g. Media rights inside the group transaction: a foreign media reference
  //      in a V2 graphic refuses the WHOLE restore (rollback: no row created,
  //      no version increment).
  const otherDeck = await trpc("decks.create", { title: "Other deck" }, cookie);
  const foreignMedia = await prisma.media.create({
    data: { path: "/tmp/foreign.png", mime: "image/png", size: 1, ownerDeckId: otherDeck.data?.id },
  });
  const countBeforeForeign = g.data.slides.length;
  const foreignPreset = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Foreign", text: "Foreign", imageAlt: "Foreign image" },
    createId: (role) => `${role}-${randomUUID()}`,
  });
  const foreignImageEntry = Object.entries(foreignPreset.elements)
    .find(([, el]) => el.kind === "image");
  if (!foreignImageEntry) throw new Error("Missing image element");
  const [foreignImageKey, foreignImage] = foreignImageEntry;
  const foreignV1 = contentGraphic.validateGraphic({
    ...foreignPreset,
    elements: { ...foreignPreset.elements, [foreignImageKey]: { ...foreignImage, assetId: foreignMedia.id } },
  });
  const foreignData = contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(foreignV1));
  const foreignRestore = await trpc("decks.restoreSlides", {
    deckId,
    structureVersion: svGroup,
    operationKey: randomUUID(),
    slides: [
      {
        position: 0,
        type: "content",
        data: foreignData,
        timerSeconds: survivor.timerSeconds,
        speakerNotes: null,
        imageId: null,
      },
    ],
  }, cookie);
  const foreignSingle = await trpc("decks.restoreSlide", {
    deckId,
    structureVersion: svGroup,
    operationKey: randomUUID(),
    position: 0,
    type: "content",
    data: foreignData,
    timerSeconds: survivor.timerSeconds,
    speakerNotes: null,
    imageId: null,
  }, cookie);
  g = await trpcQuery("decks.get", { id: deckId }, cookie);
  check(
    "a foreign media reference refuses the whole restore (rights checked server-side)",
    foreignRestore.status === 403 &&
      foreignSingle.status === 403 &&
      g.data.structureVersion === svGroup &&
      g.data.slides.length === countBeforeForeign,
    { group: foreignRestore.status, single: foreignSingle.status, sv: g.data.structureVersion },
  );
  await prisma.media.delete({ where: { id: foreignMedia.id } });

  await prisma.$disconnect();
  const failed = results.filter(([, ok]) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
