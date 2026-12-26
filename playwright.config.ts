import { defineConfig, devices } from "@playwright/test";

// E2E suite (post-MVP): auth flows + full happy path against a running app.
// The app server is NOT managed here by default in CI: the CI e2e job builds
// and starts the production server itself and sets E2E_NO_WEBSERVER=1.
// Locally, `pnpm e2e` boots the dev server automatically (or reuses one
// already listening on E2E_BASE_URL).
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3001";
const browserOverride = process.env.E2E_BROWSER;
const singleBrowser = browserOverride === "chromium" || browserOverride === "firefox" || browserOverride === "webkit"
  ? browserOverride
  : null;

export default defineConfig({
  testDir: "./e2e",
  // Fixtures use unique accounts, decks and media IDs. Local runs default to
  // two workers; each CI shard explicitly overrides this with --workers=1.
  workers: process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : 2,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"], ["blob"]] : "list",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    // Keep the trace of the FIRST attempt too (on-first-retry only documented
    // retries): needed to diagnose drag&drop gesture failures.
    trace: "retain-on-failure",
  },
  projects: singleBrowser
    ? [{ name: singleBrowser, use: { browserName: singleBrowser } }]
    : [
        // Desktop suite (mouse drag&drop path via dnd-kit PointerSensor).
        {
          name: "chromium",
          use: { browserName: "chromium" },
          testIgnore: "**/touch-dnd.spec.ts",
        },
        // Mobile emulation for the real touch drag&drop suite (CDP touch events):
        // Pixel 7 = Android profile, iPhone 13 = iOS profile — both on the Chromium
        // engine (CI installs only chromium; a real Safari/WebKit iOS run is a
        // separate recipe on a macOS runner).
        { name: "android", use: { ...devices["Pixel 7"] }, testMatch: "**/touch-dnd.spec.ts" },
        {
          name: "chromium-iphone",
          use: { ...devices["iPhone 13"], browserName: "chromium" },
          testMatch: "**/touch-dnd.spec.ts",
        },
      ],
  ...(process.env.E2E_NO_WEBSERVER
    ? {}
    : {
        webServer: {
          command: "pnpm --filter @slide-solution/web dev",
          url: `${baseURL}/login`,
          reuseExistingServer: true,
          timeout: 180_000,
          // Test-only budget: independent fixtures must not share the production
          // per-IP limit (prod default stays 10).
          env: { AUTH_RATE_LIMIT_MAX: "1000" },
        },
      }),
});
