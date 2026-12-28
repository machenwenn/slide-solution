import { PrismaClient } from "@prisma/client";
import { listContentMigrationInventory } from "../apps/web/src/server/content-migration-inventory.ts";

const usage = "Usage: pnpm exec tsx scripts/inspect-content-migration.mjs [--dry-run]";

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log([
      "Read-only Content migration inventory. Dry-run is the default and only mode.",
      usage,
      "GO reports no inventory exceptions or conflicts; it never authorizes writes.",
      "NO-GO exits with status 2. User text, media IDs, tokens, URLs and storage paths are not printed.",
    ].join("\n"));
    return;
  }
  if (args.some((argument) => argument !== "--dry-run")) {
    console.error(usage);
    console.error("Only the default read-only dry-run mode is available.");
    process.exitCode = 1;
    return;
  }

  const prisma = new PrismaClient();
  try {
    const report = await listContentMigrationInventory(prisma);
    console.log(JSON.stringify(report, null, 2));
    if (report.decision === "NO-GO") process.exitCode = 2;
  } catch {
    console.error("Content migration inventory failed; no writes were performed.");
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

await main();
