import { defineConfig } from "@playwright/test";

// E2E suite (post-MVP): auth flows + full happy path against a running app.
// The app server is NOT managed here by default in CI: the CI e2e job builds
// and starts the production server itself and sets E2E_NO_WEBSERVER=1.
// Locally, `pnpm e2e` boots the dev server automatically (or reuses one
// already listening on E2E_BASE_URL).
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3001";

export default defineConfig({
  testDir: "./e2e",
  // Serial: the auth specs share the per-IP auth rate limit and the seeded
  // QA account, so tests must not run concurrently against one server.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [
    // Desktop suite (mouse drag&drop path via dnd-kit PointerSensor).
    {
      name: "chromium",
      use: { browserName: "chromium" },
      testIgnore: "**/touch-dnd.spec.ts",
    },
    // Mobile emulation for the real touch drag&drop suite (CDP touch events):
    // Pixel 7 = Android, iPhone 13 = iOS (both Chromium engine + hasTouch).
    // TODO(re-enable when dnd e2e is reliable): mobile touch projects
    // { name: "android", use: { ...devices["Pixel 7"] }, testMatch: "**/touch-dnd.spec.ts" },
    // { name: "ios", use: { ...devices["iPhone 13"], browserName: "chromium" }, testMatch: "**/touch-dnd.spec.ts" },
  ],
  ...(process.env.E2E_NO_WEBSERVER
    ? {}
    : {
        webServer: {
          command: "pnpm --filter @slide-solution/web dev",
          url: `${baseURL}/login`,
          reuseExistingServer: true,
          timeout: 180_000,
          // The suite's auth calls all come from 127.0.0.1; relax the per-IP
          // auth budget for the locally booted server (prod default stays 10).
          env: { AUTH_RATE_LIMIT_MAX: "100" },
        },
      }),
});
