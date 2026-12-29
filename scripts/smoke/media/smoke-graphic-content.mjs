import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  contentDataFromGraphic,
  contentGraphic,
} from "../../../packages/shared/src/index.ts";
import { listMediaMetadataInventory } from "../../../apps/web/src/server/media/lifecycle.ts";

const BASE = process.env.SMOKE_URL ?? "http://localhost:3001";
const prisma = new PrismaClient();
const results = [];

function check(name, condition, extra) {
  results.push([name, !!condition]);
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && extra !== undefined ? `  -> ${JSON.stringify(extra)}` : ""}`);
  if (!condition) process.exitCode = 1;
}

async function trpc(path, input, cookie) {
  const response = await fetch(`${BASE}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ "0": { json: input } }),
  });
  const setCookie = response.headers.get("set-cookie");
  const body = await response.json();
  return {
    status: response.status,
    data: body?.[0]?.result?.data?.json ?? null,
    error: body?.[0]?.error?.json ?? null,
    cookie: setCookie ? setCookie.split(";")[0] : cookie,
  };
}

async function trpcQuery(path, input, cookie) {
  const inputParam = encodeURIComponent(JSON.stringify({ "0": { json: input } }));
  const response = await fetch(`${BASE}/api/trpc/${path}?batch=1&input=${inputParam}`, {
    headers: cookie ? { cookie } : {},
  });
  const body = await response.json();
  return {
    status: response.status,
    data: body?.[0]?.result?.data?.json ?? null,
    error: body?.[0]?.error?.json ?? null,
  };
}

async function register(email) {
  let result = await trpc("auth.register", { email, password: "password123" });
  for (let attempt = 0; attempt < 3 && result.status === 429; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    result = await trpc("auth.register", { email, password: "password123" });
  }
  return result;
}

function historicalPresetData(preset) {
  return contentDataFromGraphic(contentGraphic.createGraphicV2(preset, {
    labels: {
      title: `${preset} title`,
      subtitle: `${preset} subtitle`,
      text: `${preset} text`,
      quote: `${preset} quote`,
      attribution: `${preset} attribution`,
      imageAlt: `${preset} image`,
    },
    createId: (role) => `${preset}-${role}`,
  }));
}

function presetData(preset) {
  return historicalPresetData(preset);
}

function emptyPresetData(preset) {
  return contentDataFromGraphic(contentGraphic.createGraphicV2(preset, {
    labels: {},
    createId: (role) => `empty-${preset}-${role}`,
  }));
}

function graphicWithImage(data, assetId) {
  const next = structuredClone(data);
  for (const element of Object.values(next.graphic.elements)) {
    if (element.kind === "image") element.assetId = assetId;
  }
  return next;
}

async function importPhoto(deckId, cookie) {
  const bytes = await readFile(new URL(
    "../../../e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png",
    import.meta.url,
  ));
  const form = new FormData();
  form.set("deckId", deckId);
  form.set("operationKey", randomUUID());
  form.set("file", new Blob([bytes], { type: "image/png" }), "graphic-session.png");
  const response = await fetch(`${BASE}/api/media`, {
    method: "POST",
    headers: { cookie },
    body: form,
  });
  return { status: response.status, body: await response.json() };
}

async function readMedia(assetId, query, cookie) {
  const suffix = query ? `?${new URLSearchParams(query)}` : "";
  const response = await fetch(`${BASE}/api/media/${encodeURIComponent(assetId)}${suffix}`, {
    headers: cookie ? { cookie } : {},
  });
  return {
    status: response.status,
    width: response.headers.get("X-Media-Width"),
    height: response.headers.get("X-Media-Height"),
    bytes: Buffer.from(await response.arrayBuffer()),
  };
}

function launchInput(deck) {
  return {
    deckId: deck.id,
    deckVersion: deck.version,
    structureVersion: deck.structureVersion,
    slideVersions: Object.fromEntries(deck.slides.map((slide) => [slide.id, slide.version])),
  };
}

async function main() {
  const email = `smoke-graphic-content-${Date.now()}@example.com`;
  let result = await register(email);
  const cookie = result.cookie;
  check("host registered", result.data?.user?.email === email, result.error);

  result = await trpc("decks.create", { title: "Graphic content smoke" }, cookie);
  const deckId = result.data?.id;
  check("deck created", !!deckId, result.error);

  const operationKeys = new Map();
  for (const preset of ["title", "text-image", "quote"]) {
    const deck = (await trpcQuery("decks.get", { id: deckId }, cookie)).data;
    const input = {
      id: deckId,
      type: "content",
      data: presetData(preset),
      imageId: null,
      structureVersion: deck.structureVersion,
      operationKey: randomUUID(),
    };
    operationKeys.set(preset, input.operationKey);
    const first = await trpc("decks.addSlide", input, cookie);
    const replay = await trpc("decks.addSlide", input, cookie);
    check(
      `${preset} created with its initial graphic`,
      first.data?.data?.graphic?.schemaVersion === 2 &&
        first.data?.data?.graphic?.originPreset === preset &&
        first.data?.imageId === null && first.data?.timerSeconds === null,
      first.error ?? first.data,
    );
    check(
      `${preset} idempotent replay returns the same slide`,
      !!first.data?.id && replay.data?.id === first.data?.id,
      { first: first.data?.id, replay: replay.data?.id, error: replay.error },
    );
    const stored = await prisma.slide.findUnique({ where: { id: first.data?.id } });
    check(
      `${preset} initial data persisted`,
      stored?.data?.graphic?.schemaVersion === 2 &&
        stored?.data?.graphic?.originPreset === preset &&
        stored?.imageId === null && stored?.timerSeconds === null,
      stored,
    );
  }

  let deck = (await trpcQuery("decks.get", { id: deckId }, cookie)).data;
  check(
    "three presets produce exactly three slides and three structure increments",
    deck.slides.length === 3 && deck.structureVersion === 3,
    { slides: deck.slides.length, structureVersion: deck.structureVersion },
  );

  const reused = await trpc("decks.addSlide", {
    id: deckId,
    type: "content",
    data: presetData("title"),
    imageId: null,
    structureVersion: 0,
    operationKey: operationKeys.get("quote"),
  }, cookie);
  check(
    "reusing an operation key for another graphic is refused",
    reused.status === 409 || reused.error?.data?.code === "CONFLICT",
    reused.error,
  );

  const nonContent = await trpc("decks.addSlide", {
    id: deckId,
    type: "pickanswer",
    data: presetData("title"),
    structureVersion: deck.structureVersion,
    operationKey: randomUUID(),
  }, cookie);
  check(
    "initial graphic data cannot change a non-content slide",
    nonContent.error?.data?.code === "BAD_REQUEST",
    nonContent.error,
  );

  deck = (await trpcQuery("decks.get", { id: deckId }, cookie)).data;
  const classicAdd = await trpc("decks.addSlide", {
    id: deckId,
    type: "content",
    data: { type: "content", title: "", body: "" },
    structureVersion: deck.structureVersion,
    operationKey: randomUUID(),
  }, cookie);
  check(
    "classic Content authoring is retired",
    classicAdd.error?.data?.code === "BAD_REQUEST",
    classicAdd.error,
  );
  const legacy = { type: "content", title: "Exact legacy", body: "First line\nSecond line é和 😀" };
  const historicalSlide = await prisma.slide.create({
    data: {
      id: randomUUID(),
      deckId,
      position: deck.slides.length,
      type: "content",
      data: legacy,
      imageId: null,
      timerSeconds: 45,
      speakerNotes: "Private graphic note",
    },
  });
  const legacySlideId = historicalSlide.id;
  const classicUpdate = await trpc("decks.updateSlide", {
    deckId,
    slideId: legacySlideId,
    data: { ...legacy, body: "Changed" },
    timerSeconds: 45,
    imageId: null,
    version: historicalSlide.version,
  }, cookie);
  check(
    "classic Content sources are read-only",
    classicUpdate.error?.data?.code === "BAD_REQUEST",
    classicUpdate.error,
  );

  const historicalGraphic = {
    schemaVersion: 1,
    preset: "quote",
    background: "#FFFFFF",
    elements: {
      "smoke-quote": {
        id: "smoke-quote",
        kind: "text",
        role: "quote",
        rect: { x: 160, y: 200, width: 1280, height: 360 },
        paragraphs: [{ segments: [{ text: legacy.body, bold: false, italic: false }] }],
        fontSize: 52,
        color: "#282E3E",
        align: "center",
        fontFamily: "dm-sans",
        lineHeight: 1.2,
      },
      "smoke-attribution": {
        id: "smoke-attribution",
        kind: "text",
        role: "attribution",
        rect: { x: 160, y: 600, width: 1280, height: 100 },
        paragraphs: [{ segments: [{ text: legacy.title, bold: false, italic: false }] }],
        fontSize: 28,
        color: "#282E3E",
        align: "right",
        fontFamily: "dm-sans",
        lineHeight: 1.2,
      },
    },
    elementOrder: ["smoke-quote", "smoke-attribution"],
  };
  const historicalData = contentDataFromGraphic(historicalGraphic);
  await prisma.slide.update({
    where: { id: legacySlideId },
    data: { data: historicalData, version: { increment: 1 } },
  });
  const convertedData = contentDataFromGraphic(contentGraphic.createGraphicV2("quote", {
    labels: { quote: legacy.body, attribution: legacy.title },
    createId: (role) => `smoke-${role}`,
  }));
  const readyV1 = await prisma.slide.findUniqueOrThrow({ where: { id: legacySlideId } });
  result = await trpc("decks.updateSlide", {
    deckId,
    slideId: legacySlideId,
    data: convertedData,
    timerSeconds: 45,
    imageId: null,
    version: readyV1.version,
  }, cookie);
  const convertedVersion = result.data?.version;
  check(
    "ready V1 normalization persists V2 with its note and a null duration",
    result.data?.data?.graphic?.schemaVersion === 2 &&
      result.data?.timerSeconds === null &&
      result.data?.speakerNotes === "Private graphic note",
    result.error ?? result.data,
  );

  const stripped = await trpc("decks.updateSlide", {
    deckId,
    slideId: legacySlideId,
    data: legacy,
    timerSeconds: 45,
    imageId: null,
    version: convertedVersion,
  }, cookie);
  const v1Restore = await trpc("decks.updateSlide", {
    deckId,
    slideId: legacySlideId,
    data: historicalData,
    timerSeconds: 45,
    imageId: null,
    version: convertedVersion,
  }, cookie);
  check(
    "V2 updates refuse classic and V1 restoration",
    stripped.error?.data?.code === "BAD_REQUEST" &&
      v1Restore.error?.data?.code === "BAD_REQUEST",
    { stripped: stripped.error, v1Restore: v1Restore.error },
  );

  deck = (await trpcQuery("decks.get", { id: deckId }, cookie)).data;
  result = await trpc("decks.addSlide", {
    id: deckId,
    type: "content",
    data: emptyPresetData("text-image"),
    imageId: null,
    structureVersion: deck.structureVersion,
    operationKey: randomUUID(),
  }, cookie);
  check("text-image creation does not require an existing image", !!result.data?.id, result.error);
  await prisma.slide.update({ where: { id: legacySlideId }, data: { timerSeconds: 45 } });
  deck = (await trpcQuery("decks.get", { id: deckId }, cookie)).data;
  const legacyPosition = deck.slides.findIndex((slide) => slide.id === legacySlideId);
  const sessionsBefore = await prisma.gameSession.count({ where: { deckId } });
  const emptyImageLaunch = await trpc("sessions.create", launchInput(deck), cookie);
  check(
    "direct API launch accepts completely empty text and image zones",
    !!emptyImageLaunch.data?.pin &&
      (await prisma.gameSession.count({ where: { deckId } })) === sessionsBefore + 1,
    emptyImageLaunch.error,
  );
  const historicalLegacy = await prisma.sessionSlide.findUniqueOrThrow({
    where: {
      sessionId_id: { sessionId: emptyImageLaunch.data?.sessionId, id: legacySlideId },
    },
  });
  check("a new snapshot reads the legacy content duration without rewriting it", historicalLegacy.timerSeconds === 45);

  result = await trpc("decks.deleteSlide", {
    deckId,
    slideId: legacySlideId,
    structureVersion: deck.structureVersion,
    operationKey: randomUUID(),
  }, cookie);
  check("legacy content slide deleted for restore proof", !!result.data?.ok, result.error);
  deck = (await trpcQuery("decks.get", { id: deckId }, cookie)).data;
  result = await trpc("decks.restoreSlide", {
    deckId,
    structureVersion: deck.structureVersion,
    position: Math.max(0, legacyPosition),
    type: "content",
    data: convertedData,
    timerSeconds: 45,
    speakerNotes: "Private graphic note",
    imageId: null,
    operationKey: randomUUID(),
  }, cookie);
  check(
    "restore normalizes content duration and preserves private notes",
    result.data?.timerSeconds === null && result.data?.speakerNotes === "Private graphic note",
    result.error ?? result.data,
  );
  const historicalAfterRestore = await prisma.sessionSlide.findUniqueOrThrow({
    where: {
      sessionId_id: { sessionId: emptyImageLaunch.data?.sessionId, id: legacySlideId },
    },
  });
  check("restore never rewrites historical session duration", historicalAfterRestore.timerSeconds === 45);

  result = await trpc("decks.create", { title: "Valid graphic launch" }, cookie);
  const validDeckId = result.data?.id;
  deck = (await trpcQuery("decks.get", { id: validDeckId }, cookie)).data;
  result = await trpc("decks.addSlide", {
    id: validDeckId,
    type: "content",
    data: presetData("title"),
    imageId: null,
    structureVersion: deck.structureVersion,
    operationKey: randomUUID(),
  }, cookie);
  check("title graphic created for valid launch", !!result.data?.id, result.error);
  deck = (await trpcQuery("decks.get", { id: validDeckId }, cookie)).data;
  result = await trpc("sessions.create", launchInput(deck), cookie);
  check("launch accepts a complete graphic without an image zone", !!result.data?.pin, result.error);

  result = await trpc("decks.create", { title: "Graphic session media" }, cookie);
  const mediaDeckId = result.data?.id;
  deck = (await trpcQuery("decks.get", { id: mediaDeckId }, cookie)).data;
  result = await trpc("decks.addSlide", {
    id: mediaDeckId,
    type: "content",
    data: presetData("text-image"),
    imageId: null,
    structureVersion: deck.structureVersion,
    operationKey: randomUUID(),
  }, cookie);
  const mediaSlide = result.data;
  const imported = await importPhoto(mediaDeckId, cookie);
  const assetId = imported.body?.assetId;
  check(
    "HTTP import returns only the normalized media descriptor",
    imported.status === 201 && !!assetId &&
      Object.keys(imported.body).sort().join(",") === "assetId,height,mime,width",
    imported,
  );
  result = await trpc("decks.updateSlide", {
    deckId: mediaDeckId,
    slideId: mediaSlide.id,
    data: graphicWithImage(presetData("text-image"), assetId),
    timerSeconds: mediaSlide.timerSeconds,
    imageId: null,
    version: mediaSlide.version,
  }, cookie);
  const associatedReferences = await prisma.slideMediaReference.findMany({
    where: { slideId: mediaSlide.id },
  });
  check(
    "graphic and image identity associate atomically through V2 relations",
    result.data?.imageId === null &&
      associatedReferences.length === 1 && associatedReferences[0]?.mediaId === assetId,
    result.error ?? associatedReferences,
  );
  result = await trpc("decks.updateSpeakerNote", {
    deckId: mediaDeckId,
    slideId: mediaSlide.id,
    note: "Private graphic session note",
    version: result.data.version,
  }, cookie);
  check("private note is ready for the frozen-session privacy check", !!result.data?.version, result.error);

  deck = (await trpcQuery("decks.get", { id: mediaDeckId }, cookie)).data;
  result = await trpc("sessions.create", launchInput(deck), cookie);
  const mediaSession = result.data;
  check("launch accepts an owned ready image", !!mediaSession?.sessionId && !!mediaSession?.pin, result.error);
  const frozen = await prisma.sessionSlide.findUniqueOrThrow({
    where: { sessionId_id: { sessionId: mediaSession.sessionId, id: mediaSlide.id } },
  });
  const frozenImage = Object.values(frozen.data.graphic.elements).find((element) => element.kind === "image");
  const frozenReferences = await prisma.sessionSlideMediaReference.findMany({
    where: { sessionId: mediaSession.sessionId, slideId: mediaSlide.id },
  });
  check(
    "session trigger copies graphic data and freezes per-element media relations",
    frozen.imageId === null && frozen.mediaId === null && frozenImage?.assetId === assetId &&
      frozenReferences.length === 1 && frozenReferences[0]?.mediaId === assetId &&
      frozenReferences[0]?.elementId === frozenImage?.id,
    { imageId: frozen.imageId, mediaId: frozen.mediaId, frozenImage, frozenReferences },
  );
  const mediaRow = await prisma.media.findUniqueOrThrow({ where: { id: assetId } });
  if (!mediaRow.storageKey || !process.env.MEDIA_STORAGE_DIR) throw new Error("Media smoke storage is not configured");
  const storedBytes = await readFile(join(process.env.MEDIA_STORAGE_DIR, mediaRow.storageKey));
  const sessionPayload = await trpcQuery("sessions.getById", { sessionId: mediaSession.sessionId }, cookie);
  const serializedSession = JSON.stringify(sessionPayload.data);
  check(
    "historical payload preserves graphic but excludes notes and storage keys",
    serializedSession.includes(assetId) &&
      !serializedSession.includes("Private graphic session note") &&
      !serializedSession.includes(mediaRow.storageKey),
    serializedSession.slice(0, 300),
  );

  result = await trpc("decks.delete", { id: mediaDeckId }, cookie);
  check("source deck deletion succeeds after launch", result.data?.id === mediaDeckId, result.error);
  const restarted = new PrismaClient();
  try {
    const frozenAfterDelete = await restarted.sessionSlide.findUniqueOrThrow({
      where: { sessionId_id: { sessionId: mediaSession.sessionId, id: mediaSlide.id } },
    });
    const frozenReferencesAfterDelete = await restarted.sessionSlideMediaReference.count({
      where: { sessionId: mediaSession.sessionId, slideId: mediaSlide.id },
    });
    check(
      "a new Prisma client reads the unchanged frozen graphic and relations after deck deletion",
      frozenAfterDelete.mediaId === null && frozenReferencesAfterDelete === 1 &&
        frozenAfterDelete.data.graphic.elements[frozenImage?.id]?.assetId === assetId &&
        frozenAfterDelete.speakerNotes === "Private graphic session note",
      frozenAfterDelete,
    );
    const hostRead = await readMedia(assetId, { host: "1", sessionId: mediaSession.sessionId }, cookie);
    check(
      "historical host reads identical bytes and normalized dimensions without the deck",
      hostRead.status === 200 && hostRead.bytes.equals(storedBytes) &&
        hostRead.width === String(mediaRow.width) && hostRead.height === String(mediaRow.height),
      { status: hostRead.status, width: hostRead.width, height: hostRead.height },
    );

    await restarted.gameSession.update({
      where: { id: mediaSession.sessionId },
      data: { status: "running", phase: "show", currentSlideIndex: frozen.position },
    });
    const publicQuery = { pin: mediaSession.pin, slideId: mediaSlide.id, sessionId: mediaSession.sessionId };
    const publicRead = await readMedia(assetId, publicQuery);
    check(
      "authorized projector reads the same frozen bytes after deck deletion",
      publicRead.status === 200 && publicRead.bytes.equals(storedBytes),
      { status: publicRead.status },
    );

    const otherEmail = `smoke-graphic-other-${Date.now()}@example.com`;
    const otherRegistration = await register(otherEmail);
    const otherCookie = otherRegistration.cookie;
    const deniedRead = await readMedia(assetId, {}, otherCookie);
    check("another account cannot read the private media", deniedRead.status === 404, deniedRead.status);

    result = await trpc("decks.create", { title: "Cross-account launch" }, otherCookie);
    const crossDeckId = result.data?.id;
    deck = (await trpcQuery("decks.get", { id: crossDeckId }, otherCookie)).data;
    result = await trpc("decks.addSlide", {
      id: crossDeckId,
      type: "content",
      data: presetData("text-image"),
      imageId: null,
      structureVersion: deck.structureVersion,
      operationKey: randomUUID(),
    }, otherCookie);
    const crossSlide = result.data;
    const crossData = graphicWithImage(presetData("text-image"), assetId);
    const crossImage = Object.values(crossData.graphic.elements).find((element) => element.kind === "image");
    if (!crossImage) throw new Error("Cross-account image fixture missing");
    await prisma.$transaction([
      prisma.slide.update({
        where: { id: crossSlide.id },
        data: { data: crossData, imageId: null },
      }),
      prisma.slideMediaReference.create({
        data: { slideId: crossSlide.id, elementId: crossImage.id, mediaId: assetId },
      }),
    ]);
    deck = (await trpcQuery("decks.get", { id: crossDeckId }, otherCookie)).data;
    const crossSessionsBefore = await prisma.gameSession.count({ where: { deckId: crossDeckId } });
    const crossLaunch = await trpc("sessions.create", launchInput(deck), otherCookie);
    check(
      "launch rechecks media ownership and creates no session on refusal",
      JSON.stringify(crossLaunch.error).includes("MEDIA_LAUNCH_UNAVAILABLE") &&
        (await prisma.gameSession.count({ where: { deckId: crossDeckId } })) === crossSessionsBefore,
      crossLaunch.error,
    );

    const ownerRecord = await prisma.user.findUniqueOrThrow({ where: { email } });
    result = await trpc("decks.create", { title: "Unavailable media launch" }, cookie);
    const pendingDeckId = result.data?.id;
    deck = (await trpcQuery("decks.get", { id: pendingDeckId }, cookie)).data;
    result = await trpc("decks.addSlide", {
      id: pendingDeckId,
      type: "content",
      data: presetData("text-image"),
      imageId: null,
      structureVersion: deck.structureVersion,
      operationKey: randomUUID(),
    }, cookie);
    const pendingSlide = result.data;
    const pendingMedia = await prisma.media.create({
      data: {
        path: "pending-smoke",
        storageKey: "pending-smoke",
        mime: "image/png",
        size: 1,
        width: 1,
        height: 1,
        state: "pending",
        ownerId: ownerRecord.id,
      },
    });
    const pendingData = graphicWithImage(presetData("text-image"), pendingMedia.id);
    const pendingImage = Object.values(pendingData.graphic.elements).find((element) => element.kind === "image");
    if (!pendingImage) throw new Error("Pending image fixture missing");
    await prisma.$transaction([
      prisma.slide.update({
        where: { id: pendingSlide.id },
        data: { data: pendingData, imageId: null },
      }),
      prisma.slideMediaReference.create({
        data: { slideId: pendingSlide.id, elementId: pendingImage.id, mediaId: pendingMedia.id },
      }),
    ]);
    deck = (await trpcQuery("decks.get", { id: pendingDeckId }, cookie)).data;
    const pendingSessionsBefore = await prisma.gameSession.count({ where: { deckId: pendingDeckId } });
    const pendingLaunch = await trpc("sessions.create", launchInput(deck), cookie);
    check(
      "launch refuses unavailable media and rolls back the session insert",
      JSON.stringify(pendingLaunch.error).includes("MEDIA_LAUNCH_UNAVAILABLE") &&
        (await prisma.gameSession.count({ where: { deckId: pendingDeckId } })) === pendingSessionsBefore,
      pendingLaunch.error,
    );

    const incompleteMedia = await prisma.media.create({
      data: {
        path: "legacy-incomplete-smoke",
        storageKey: "legacy-incomplete-smoke",
        mime: "image/png",
        size: 1,
        width: null,
        height: null,
        state: "ready",
        ownerId: ownerRecord.id,
      },
    });
    const incompleteData = graphicWithImage(presetData("text-image"), incompleteMedia.id);
    await prisma.$transaction([
      prisma.slide.update({
        where: { id: pendingSlide.id },
        data: { data: incompleteData, imageId: null },
      }),
      prisma.slideMediaReference.updateMany({
        where: { slideId: pendingSlide.id },
        data: { mediaId: incompleteMedia.id },
      }),
    ]);
    const inventory = await listMediaMetadataInventory(prisma);
    const incompleteRow = inventory.find((row) => row.id === incompleteMedia.id);
    check(
      "read-only inventory reports incomplete legacy metadata without invented dimensions",
      incompleteRow?.width === null &&
        incompleteRow.height === null &&
        incompleteRow.hasStorageKey &&
        incompleteRow.slideReferences === 1 &&
        incompleteRow.sessionReferences === 0,
      incompleteRow,
    );
    deck = (await trpcQuery("decks.get", { id: pendingDeckId }, cookie)).data;
    const incompleteLaunch = await trpc("sessions.create", launchInput(deck), cookie);
    check(
      "launch refuses incomplete legacy media and creates no partial session",
      JSON.stringify(incompleteLaunch.error).includes("MEDIA_LAUNCH_UNAVAILABLE") &&
        (await prisma.gameSession.count({ where: { deckId: pendingDeckId } })) === pendingSessionsBefore,
      incompleteLaunch.error,
    );

    await restarted.gameSession.update({
      where: { id: mediaSession.sessionId },
      data: { status: "ended", phase: "ended" },
    });
    const endedPublicRead = await readMedia(assetId, publicQuery);
    const historicalRead = await readMedia(
      assetId,
      { host: "1", sessionId: mediaSession.sessionId },
      cookie,
    );
    check(
      "ended sessions deny public bytes but preserve authorized historical reads",
      endedPublicRead.status === 404 && historicalRead.status === 200 && historicalRead.bytes.equals(storedBytes),
      { publicStatus: endedPublicRead.status, hostStatus: historicalRead.status },
    );
  } finally {
    await restarted.$disconnect();
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
