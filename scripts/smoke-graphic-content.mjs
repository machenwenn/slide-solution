import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import {
  contentDataFromGraphic,
  contentGraphic,
  convertLegacyContentToGraphic,
} from "../packages/shared/src/index.ts";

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

function presetData(preset) {
  return contentDataFromGraphic(contentGraphic.createGraphicPreset(preset, {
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
      first.data?.data?.graphic?.preset === preset && first.data?.imageId === null,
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
      stored?.data?.graphic?.preset === preset && stored?.imageId === null,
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
  result = await trpc("decks.addSlide", {
    id: deckId,
    type: "content",
    structureVersion: deck.structureVersion,
    operationKey: randomUUID(),
  }, cookie);
  const legacySlideId = result.data?.id;
  const legacy = { type: "content", title: "Exact legacy", body: "First line\nSecond line é和 😀" };
  result = await trpc("decks.updateSlide", {
    deckId,
    slideId: legacySlideId,
    data: legacy,
    timerSeconds: 45,
    imageId: null,
    version: result.data?.version,
  }, cookie);
  check("legacy content prepared", result.data?.data?.body === legacy.body, result.error);
  result = await trpc("decks.updateSpeakerNote", {
    deckId,
    slideId: legacySlideId,
    note: "Private graphic note",
    version: result.data?.version,
  }, cookie);
  const noteVersion = result.data?.version;
  const converted = convertLegacyContentToGraphic(legacy, null, "quote", {
    createId: (role) => `smoke-${role}`,
  });
  result = await trpc("decks.updateSlide", {
    deckId,
    slideId: legacySlideId,
    data: converted.data,
    timerSeconds: 45,
    imageId: null,
    version: noteVersion,
  }, cookie);
  const convertedVersion = result.data?.version;
  check(
    "voluntary conversion persists graphic, timer and note together",
    result.data?.data?.graphic?.preset === "quote" &&
      result.data?.timerSeconds === 45 &&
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
  check(
    "an unmarked graphic removal remains forbidden",
    stripped.error?.data?.code === "BAD_REQUEST",
    stripped.error,
  );
  result = await trpc("decks.updateSlide", {
    deckId,
    slideId: legacySlideId,
    data: legacy,
    timerSeconds: 45,
    imageId: null,
    graphicConversionUndo: true,
    version: convertedVersion,
  }, cookie);
  const undoVersion = result.data?.version;
  check(
    "explicit conversion undo restores the exact legacy representation",
    result.data?.data?.type === "content" &&
      result.data?.data?.graphic === undefined &&
      result.data?.data?.title === legacy.title &&
      result.data?.data?.body === legacy.body &&
      result.data?.timerSeconds === 45 &&
      result.data?.speakerNotes === "Private graphic note",
    result.error ?? result.data,
  );
  result = await trpc("decks.updateSlide", {
    deckId,
    slideId: legacySlideId,
    data: converted.data,
    timerSeconds: 45,
    imageId: null,
    version: undoVersion,
  }, cookie);
  check("conversion redo persists the graphic again", result.data?.data?.graphic?.preset === "quote", result.error);

  deck = (await trpcQuery("decks.get", { id: deckId }, cookie)).data;
  result = await trpc("decks.addSlide", {
    id: deckId,
    type: "content",
    data: presetData("text-image"),
    imageId: null,
    structureVersion: deck.structureVersion,
    operationKey: randomUUID(),
  }, cookie);
  check("text-image creation does not require an existing image", !!result.data?.id, result.error);
  deck = (await trpcQuery("decks.get", { id: deckId }, cookie)).data;
  const sessionsBefore = await prisma.gameSession.count({ where: { deckId } });
  const missingImageLaunch = await trpc("sessions.create", launchInput(deck), cookie);
  check(
    "launch refuses a text-image slide with no image",
    missingImageLaunch.error?.data?.code === "BAD_REQUEST" &&
      (await prisma.gameSession.count({ where: { deckId } })) === sessionsBefore,
    missingImageLaunch.error,
  );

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
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
