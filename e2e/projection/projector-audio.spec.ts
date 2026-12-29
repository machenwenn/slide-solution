import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  createDeckWithQuiz,
  createDeckWithSlide,
  joinPlayer,
  registerHost,
  startSession,
} from "../support/test-utils";

interface AudioEvent {
  type: string;
  src: string;
  currentTime: number;
  at: number;
}

type AudioWindow = typeof window & {
  __audioEvents?: AudioEvent[];
  __audioObserverInstalled?: boolean;
  __audioBlockInstalled?: boolean;
  __audioUnlocked?: boolean;
};

const AUDIO = {
  lobby: "/audio/lobby.wav",
  slide: "/audio/slide.wav",
  countdown: "/audio/countdown-5s.wav",
  reveal: "/audio/reveal.wav",
  leaderboard: "/audio/leaderboard.wav",
} as const;

function autoplayBlock(): void {
  const audioWindow = window as AudioWindow;
  if (audioWindow.__audioBlockInstalled) return;
  audioWindow.__audioBlockInstalled = true;
  audioWindow.__audioUnlocked = false;
  const unlock = () => {
    audioWindow.__audioUnlocked = true;
  };
  window.addEventListener("pointerdown", unlock, { capture: true });
  window.addEventListener("keydown", unlock, { capture: true });
  const originalPlay = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "play")?.value as (
    this: HTMLMediaElement,
  ) => Promise<void>;
  HTMLMediaElement.prototype.play = function () {
    if (!audioWindow.__audioUnlocked) {
      return Promise.reject(new DOMException("Autoplay blocked for E2E", "NotAllowedError"));
    }
    return originalPlay.call(this);
  };
}

function audioObserver(): void {
  const audioWindow = window as AudioWindow;
  if (audioWindow.__audioObserverInstalled) return;
  audioWindow.__audioObserverInstalled = true;
  audioWindow.__audioEvents = [];
  const sources = new WeakMap<HTMLMediaElement, string>();
  const record = (type: string, audio: HTMLMediaElement) => {
    const currentSource = audio.currentSrc || audio.src;
    if (currentSource) sources.set(audio, currentSource);
    audioWindow.__audioEvents?.push({
      type,
      src: currentSource || sources.get(audio) || "",
      currentTime: audio.currentTime,
      at: performance.now(),
    });
  };
  const observe = (audio: HTMLMediaElement) => {
    const observed = audio as HTMLMediaElement & { __audioObserved?: boolean };
    if (observed.__audioObserved) return;
    observed.__audioObserved = true;
    for (const type of ["playing", "pause", "ended", "loadedmetadata"]) {
      audio.addEventListener(type, () => record(type, audio));
    }
  };
  const originalLoad = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "load")?.value as (
    this: HTMLMediaElement,
  ) => void;
  HTMLMediaElement.prototype.load = function () {
    observe(this);
    record("load", this);
    originalLoad.call(this);
  };
  const originalPlay = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "play")?.value as (
    this: HTMLMediaElement,
  ) => Promise<void>;
  HTMLMediaElement.prototype.play = function () {
    observe(this);
    record("play-request", this);
    return originalPlay.call(this).then(
      () => record("play-resolved", this),
      (error: unknown) => {
        record("play-rejected", this);
        throw error;
      },
    );
  };
  const originalPause = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "pause")?.value as (
    this: HTMLMediaElement,
  ) => void;
  HTMLMediaElement.prototype.pause = function () {
    observe(this);
    record("pause-call", this);
    originalPause.call(this);
  };
}

async function installAutoplayBlock(page: Page): Promise<void> {
  await page.addInitScript(autoplayBlock);
  await page.evaluate(autoplayBlock);
}

async function installAudioObserver(page: Page): Promise<void> {
  await page.addInitScript(audioObserver);
  await page.evaluate(audioObserver);
}

async function readAudioEvents(page: Page): Promise<AudioEvent[]> {
  return page.evaluate(() => (window as AudioWindow).__audioEvents ?? []);
}

async function countAudioEvents(page: Page, track: string, type: string): Promise<number> {
  return (await readAudioEvents(page)).filter(
    (event) => event.src.includes(track) && event.type === type,
  ).length;
}

async function waitForAudioEvent(
  page: Page,
  track: string,
  types: string | string[],
  after = 0,
  timeout = 10_000,
): Promise<AudioEvent> {
  const accepted = Array.isArray(types) ? types : [types];
  let match: AudioEvent | undefined;
  try {
    await expect
      .poll(
        async () => {
          match = (await readAudioEvents(page)).find(
            (event) =>
              event.src.includes(track) && accepted.includes(event.type) && event.at >= after,
          );
          return match !== undefined;
        },
        { timeout },
      )
      .toBe(true);
  } catch (error) {
    const events = await readAudioEvents(page);
    throw new Error(`Missing ${accepted.join("/")} for ${track}: ${JSON.stringify(events)}`, {
      cause: error,
    });
  }
  if (!match) throw new Error(`Missing audio event ${accepted.join("/")} for ${track}`);
  return match;
}

async function openLobbyProjector(browser: Browser, pin: string): Promise<Page> {
  const projector = await browser.newPage();
  await installAutoplayBlock(projector);
  await installAudioObserver(projector);
  await projector.goto(`/s/${pin}`);
  await waitForAudioEvent(projector, AUDIO.lobby, "play-rejected");
  await projector.keyboard.press("Space");
  await waitForAudioEvent(projector, AUDIO.lobby, "playing");
  return projector;
}

async function setSlideTimer(host: Page, seconds: number): Promise<void> {
  const timer = host.getByRole("spinbutton", { name: /Duration/ });
  // A no-op set (the slide already has this duration, e.g. the server default
  // of 10s on a freshly created slide) must produce NO write: the draft
  // compares equal to the confirmed value. Only a real
  // change waits for the autosave response.
  if ((await timer.inputValue()) === String(seconds)) {
    await expect(timer).toHaveValue(String(seconds));
    return;
  }
  await Promise.all([
    host.waitForResponse((response) => response.url().includes("decks.updateSlide") && response.ok()),
    timer.fill(String(seconds)),
  ]);
  await expect(timer).toHaveValue(String(seconds));
}

test("projector audio follows countdown, reveal, leaderboards, and end", async ({ browser }) => {
  const host = await registerHost(browser, "audio");
  await installAudioObserver(host);
  await createDeckWithQuiz(host, "Audio deck");
  await setSlideTimer(host, 6);
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Audio Player");
  await installAudioObserver(player);
  const projector = await openLobbyProjector(browser, pin);

  await host.getByRole("button", { name: "Start", exact: true }).click();
  const slideStart = await waitForAudioEvent(projector, AUDIO.slide, "playing");
  const countdownStart = await waitForAudioEvent(projector, AUDIO.countdown, "playing", 0, 15_000);
  const transitionMs = countdownStart.at - slideStart.at;
  expect(transitionMs).toBeGreaterThan(500);
  expect(transitionMs).toBeLessThan(2500);
  const expectedOffset = Math.max(0, (transitionMs - 1000) / 1000);
  const offsetErrorMs = Math.abs(countdownStart.currentTime - expectedOffset) * 1000;
  expect(offsetErrorMs).toBeLessThan(750);
  test.info().annotations.push({
    type: "countdown-sync",
    description: `transition=${transitionMs.toFixed(1)}ms offsetError=${offsetErrorMs.toFixed(1)}ms`,
  });

  const revealButton = host.getByRole("button", { name: "Reveal", exact: true });
  await expect(revealButton).toBeVisible({ timeout: 15_000 });
  await waitForAudioEvent(projector, AUDIO.countdown, ["pause", "ended"], countdownStart.at);
  const revealAfter = await projector.evaluate(() => performance.now());
  await revealButton.click();
  await waitForAudioEvent(projector, AUDIO.reveal, "playing", revealAfter);
  await waitForAudioEvent(projector, AUDIO.reveal, "ended", revealAfter, 6000);
  await projector.keyboard.press("Space");
  await projector.waitForTimeout(250);
  expect(await countAudioEvents(projector, AUDIO.reveal, "play-request")).toBe(1);

  const intermediateAfter = await projector.evaluate(() => performance.now());
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await waitForAudioEvent(projector, AUDIO.leaderboard, "playing", intermediateAfter);
  const finalAfter = await projector.evaluate(() => performance.now());
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await waitForAudioEvent(projector, AUDIO.leaderboard, "playing", finalAfter);
  const endAfter = await projector.evaluate(() => performance.now());
  host.once("dialog", (dialog) => void dialog.accept());
  await host.getByRole("button", { name: "End session", exact: true }).click();
  await waitForAudioEvent(projector, AUDIO.leaderboard, "pause", endAfter);

  expect((await readAudioEvents(host)).filter((event) => event.src.includes("/audio/"))).toHaveLength(0);
  expect((await readAudioEvents(player)).filter((event) => event.src.includes("/audio/"))).toHaveLength(0);
});

test("disconnected voters do not stop music and early lock prevents countdown", async ({ browser }) => {
  const host = await registerHost(browser, "audio-early");
  await createDeckWithQuiz(host, "Early lock deck");
  await setSlideTimer(host, 10);
  const pin = await startSession(host);
  const alice = await joinPlayer(browser, pin, "Alice");
  const bob = await joinPlayer(browser, pin, "Bob");
  const projector = await openLobbyProjector(browser, pin);

  const startedAt = Date.now();
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await waitForAudioEvent(projector, AUDIO.slide, "playing");
  const bobUrl = bob.url();
  await bob.goto("about:blank");
  await expect(projector.getByTestId("connected-count")).toHaveText("1 player connected");
  await alice.getByRole("button", { name: "Option 1", exact: true }).click();
  await expect(host.getByRole("button", { name: "Reveal", exact: true })).toHaveCount(0);
  await projector.waitForTimeout(400);
  expect(await countAudioEvents(projector, AUDIO.slide, "pause")).toBe(0);

  await bob.goto(bobUrl);
  await expect(projector.getByTestId("connected-count")).toHaveText("2 players connected");
  const lockAfter = await projector.evaluate(() => performance.now());
  await bob.getByRole("button", { name: "Option 2", exact: true }).click();
  await waitForAudioEvent(projector, AUDIO.slide, "pause", lockAfter);
  await expect(host.getByRole("button", { name: "Reveal", exact: true })).toBeVisible();
  const remainingWait = 10_500 - (Date.now() - startedAt);
  if (remainingWait > 0) await projector.waitForTimeout(remainingWait);
  expect(await countAudioEvents(projector, AUDIO.countdown, "play-request")).toBe(0);
});

test("lock during countdown stops it and prevents a later restart", async ({ browser }) => {
  const host = await registerHost(browser, "audio-lock");
  await createDeckWithQuiz(host, "Countdown lock deck");
  await setSlideTimer(host, 6);
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Countdown Player");
  const projector = await openLobbyProjector(browser, pin);

  await host.getByRole("button", { name: "Start", exact: true }).click();
  const countdownStart = await waitForAudioEvent(projector, AUDIO.countdown, "playing", 0, 15_000);
  const answerAfter = await projector.evaluate(() => performance.now());
  await player.getByRole("button", { name: "Option 1", exact: true }).click();
  const pause = await waitForAudioEvent(projector, AUDIO.countdown, "pause", answerAfter);
  const stopMs = pause.at - answerAfter;
  expect(stopMs).toBeLessThan(2500);
  test.info().annotations.push({
    type: "lock-stop",
    description: `${stopMs.toFixed(1)}ms from answer click, including network latency`,
  });
  await expect(host.getByRole("button", { name: "Reveal", exact: true })).toBeVisible();
  const remainingWait = await projector.evaluate(
    (start) => Math.max(0, 5500 - (performance.now() - start)),
    countdownStart.at,
  );
  await projector.waitForTimeout(remainingWait);
  expect(await countAudioEvents(projector, AUDIO.countdown, "play-request")).toBe(1);
});

test("late projector opening resumes countdown at the server position", async ({ browser }) => {
  const host = await registerHost(browser, "audio-late");
  await createDeckWithQuiz(host, "Late projector deck");
  await setSlideTimer(host, 5);
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Late Player");
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await host.waitForTimeout(2000);

  const projector = await browser.newPage();
  await installAutoplayBlock(projector);
  await installAudioObserver(projector);
  await projector.goto(`/s/${pin}`);
  await waitForAudioEvent(projector, AUDIO.countdown, "play-rejected");
  await projector.keyboard.press("Space");
  const countdownStart = await waitForAudioEvent(projector, AUDIO.countdown, "playing");
  expect(countdownStart.currentTime).toBeGreaterThan(1);
  test.info().annotations.push({
    type: "late-resume",
    description: `offset=${countdownStart.currentTime.toFixed(3)}s`,
  });
  expect(await countAudioEvents(projector, AUDIO.slide, "play-request")).toBe(0);
  await player.getByRole("button", { name: "Option 1", exact: true }).click();
});

test("content slide is silent after the lobby", async ({ browser }) => {
  const host = await registerHost(browser, "audio-content");
  await createDeckWithSlide(host, "content", "Content deck", { legacyContent: true });
  const pin = await startSession(host);
  const projector = await openLobbyProjector(browser, pin);

  const contentAfter = await projector.evaluate(() => performance.now());
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await waitForAudioEvent(projector, AUDIO.lobby, "pause", contentAfter);
  await projector.waitForTimeout(400);
  expect(await countAudioEvents(projector, AUDIO.slide, "play-request")).toBe(0);
  expect(await countAudioEvents(projector, AUDIO.countdown, "play-request")).toBe(0);
  host.once("dialog", (dialog) => void dialog.accept());
  await host.getByRole("button", { name: "End now", exact: true }).click();
  await expect(projector.getByText("Thank you!", { exact: true })).toBeVisible();
});
