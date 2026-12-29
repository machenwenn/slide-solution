import assert from "node:assert/strict";
import test from "node:test";
import { buildProtocol, buildEnvironment } from "./bench-protocol.mjs";

test("buildProtocol returns protocol descriptor from config", () => {
  const protocol = buildProtocol({
    warmups: 3,
    repetitions: 10,
    verifyDocument: true,
    mediaReadLimit: 100,
  });
  assert.equal(protocol.warmups, 3);
  assert.equal(protocol.repetitions, 10);
  assert.equal(protocol.documentVerification, "decks.get deep comparison after every commit and restoring Undo");
  assert.match(protocol.mediaReadPacing, /100 reads per 60000 ms/);
  assert.equal(protocol.stressScope, "server-ssr-only");
});

test("buildProtocol reflects verifyDocument=false", () => {
  const protocol = buildProtocol({
    warmups: 0,
    repetitions: 1,
    verifyDocument: false,
    mediaReadLimit: 50,
  });
  assert.equal(protocol.documentVerification, "not enabled");
  assert.match(protocol.mediaReadPacing, /50 reads per 60000 ms/);
});

test("buildEnvironment collects metadata with injectable deps", () => {
  const env = buildEnvironment(
    {
      buildSha: "abc123",
      buildBranch: "feat/test",
      viewport: [1500, 900],
      density: 2,
      mobileViewport: true,
    },
    "120.0.0",
    {
      git: (args) => (args[0] === "rev-parse" ? "def456" : "main"),
      pnpmVersion: () => "9.0.0",
    },
  );
  assert.equal(env.sha, "abc123");
  assert.equal(env.branch, "feat/test");
  assert.equal(env.harnessSha, "def456");
  assert.equal(env.harnessBranch, "main");
  assert.equal(env.browser, "Chromium 120.0.0");
  assert.equal(env.pnpm, "9.0.0");
  assert.deepEqual(env.viewport, { width: 1500, height: 900, deviceScaleFactor: 2 });
  assert.match(env.input, /mobile viewport/);
});

test("buildEnvironment uses desktop input when not mobile", () => {
  const env = buildEnvironment(
    {
      buildSha: "abc123",
      buildBranch: "main",
      viewport: [1280, 720],
      density: 1,
      mobileViewport: false,
    },
    "120.0.0",
    {
      git: () => "x",
      pnpmVersion: () => "9.0.0",
    },
  );
  assert.match(env.input, /desktop mouse/);
});
