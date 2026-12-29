// Static audit: the app must make ZERO runtime calls to external/blocked
// services (AGENTS.md constraint 1 — Great Firewall compliance).
//
//   node scripts/audit-external-calls.mjs
//
// Scans tracked source files (git ls-files) for banned hosts/URLs and for
// remote stylesheet/script/font imports. Exits non-zero on any finding.
// Runtime verification on the VM: `scripts/audit-external-calls.mjs --live <url>`
// is intentionally NOT automated here; use the static audit + nginx logs.

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const BANNED = [
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "firebase",
  "googleapis.com",
  "recaptcha",
  "supabase",
  "amazonaws.com",
  "s3.amazonaws.com",
  "vercel",
  "cloudflare",
  "cdn.jsdelivr.net",
  "unpkg.com",
  "cdnjs.cloudflare.com",
  "sentry.io",
  "google-analytics.com",
  "googletagmanager.com",
  "doubleclick.net",
  "facebook.net",
  "twitter.com",
  "analytics",
];

// Extensions scanned for host references.
const SCAN_EXT = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts",
  ".css", ".scss", ".html", ".json", ".md", ".sh", ".conf", ".service", ".mts",
]);

const SELF = "scripts/ci/checks/audit-external-calls.mjs";
const files = execSync("git ls-files", { encoding: "utf8" })
  .split("\n")
  .filter((f) => f && f !== SELF && !f.startsWith("pnpm-lock.yaml") && !f.includes("node_modules"))
  .filter((f) => {
    const dot = f.lastIndexOf(".");
    return dot > 0 && SCAN_EXT.has(f.slice(dot));
  });

let findings = 0;
const findingsList = [];
for (const file of files) {
  let content;
  try {
    content = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  // Host mentions are only meaningful in code/config — markdown docs quote
  // the banned list in prose (AGENTS.md, decisions) and are not runtime calls.
  if (!file.endsWith(".md")) {
    const lower = content.toLowerCase();
    for (const banned of BANNED) {
      if (lower.includes(banned)) {
        findings++;
        findingsList.push(`${file}: contains "${banned}"`);
      }
    }
  }
  // remote resource loads (fonts, scripts, styles, images) — must be same-origin
  const remoteRefs = content.match(/(\b(?:src|href)\s*=\s*["']https?:\/\/|@import\s+["']https?:\/\/|url\(\s*["']?https?:\/\/)/gi);
  if (remoteRefs) {
    findings++;
    findingsList.push(`${file}: remote resource reference ${JSON.stringify(remoteRefs[0])}`);
  }
}

// package.json dependencies are allowed to be fetched at BUILD time only
// (npm registry), never called at runtime — nothing to check beyond the hosts above.

if (findings > 0) {
  console.error("EXTERNAL-CALL AUDIT FAILED:");
  for (const f of findingsList) console.error("  - " + f);
  process.exit(1);
}
console.log(`EXTERNAL-CALL AUDIT PASSED: scanned ${files.length} files, zero external runtime references.`);
