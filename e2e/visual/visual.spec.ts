import { expect, test } from "@playwright/test";

// Visual regression snapshots (spec §22.3): the public screens at the 8
// reference resolutions. Deterministic by construction:
// - fixed default locale (en, no cookie),
// - `reducedMotion: "reduce"` so every motion/CSS entrance renders its final
//   state immediately (this also exercises the reduced-motion path),
// - `animations: "disabled"` + hidden caret for Playwright screenshots,
// - no timers, no random data on these screens.
// Session screens (decks, editor, host, projector, player in-session) are
// covered functionally by the other specs; add snapshots for them later with
// masked dynamic data (email, PIN) when needed.

const VIEWPORTS = [
  ["small-phone", 320, 568],
  ["phone", 375, 812],
  ["large-phone", 430, 932],
  ["tablet", 768, 1024],
  ["laptop", 1366, 768],
  ["desktop", 1440, 900],
  ["projector-hd", 1280, 720],
  ["projector-fhd", 1920, 1080],
] as const;

// Per-screen diff tolerance. The home hero uses large display text, which is
// the most sensitive to font rasterizer differences between OS images
// (DM Sans is self-hosted, but fallback glyphs/hinting still vary); the other
// screens render mostly small text and stay at the strict 5%.
const SCREENS: readonly (readonly [string, string, number?])[] = [
  ["home", "/", 0.2],
  ["login", "/login"],
  ["register", "/register"],
  ["play-join", "/play"],
  ["not-found", "/no-such-page"],
];

for (const [vpName, width, height] of VIEWPORTS) {
  test.describe(`viewport ${vpName} (${width}x${height})`, () => {
    test.use({
      viewport: { width, height },
      reducedMotion: "reduce",
    });
    for (const [screenName, path, tolerance] of SCREENS) {
      test(`${screenName} matches the reference snapshot`, async ({ page }) => {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        // Wait for the self-hosted DM Sans to be active, otherwise the capture
        // can race the font swap and differ across machines.
        await page.evaluate(() => document.fonts.ready);
        // Neutralize purely decorative layers: radial-gradient dot grids and
        // background-clip gradient text rasterize slightly differently across
        // GPU/software renderers, which would make snapshots environment-
        // dependent. Content, layout, typography and solid colors stay tested.
        await page.addStyleTag({
          content:
            ".reactbits-dotgrid { display: none !important; } " +
            ".text-gradient { background: none !important; -webkit-background-clip: border-box !important; background-clip: border-box !important; color: #4255ff !important; }",
        });
        await expect(page).toHaveScreenshot(`${screenName}-${vpName}.png`, {
          animations: "disabled",
          caret: "hide",
          // Tolerance for emoji/system-font fallback differences across OS
          // images; the app font (DM Sans) is self-hosted and identical.
          maxDiffPixelRatio: tolerance ?? 0.05,
        });
      });
    }
  });
}
