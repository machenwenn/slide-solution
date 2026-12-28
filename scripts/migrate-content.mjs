import { PrismaClient } from "@prisma/client";
import { listContentMigrationInventory } from "../apps/web/src/server/content-migration-inventory.ts";
import { applyContentMigration } from "../apps/web/src/server/content-migration-writer.ts";

const usage = "Usage: pnpm exec tsx scripts/migrate-content.mjs [--dry-run | --apply --backup-id ID --database-confirmation NAME [--batch-size N] [--max-batches N] [--cursor ID]]";
const valueFlags = new Set(["--backup-id", "--database-confirmation", "--batch-size", "--max-batches", "--cursor"]);

function parseArguments(args) {
  const flags = new Set();
  const values = new Map();
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--apply" || argument === "--dry-run") {
      if (flags.has(argument)) throw new Error("Duplicate migration flag");
      flags.add(argument);
      continue;
    }
    if (!valueFlags.has(argument) || flags.has(argument)) throw new Error("Unknown migration flag");
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error("Missing migration option value");
    flags.add(argument);
    values.set(argument, value);
    index += 1;
  }
  if (flags.has("--apply") && flags.has("--dry-run")) throw new Error("Conflicting migration modes");
  return { apply: flags.has("--apply"), values };
}

function integerOption(values, name, fallback) {
  const value = values.get(name);
  if (value === undefined) return fallback;
  if (!/^[1-9][0-9]*$/.test(value)) throw new Error("Invalid migration integer option");
  return Number(value);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log([
      "Content migration defaults to a read-only inventory.",
      usage,
      "Apply additionally requires CONTENT_MIGRATION_APPLY_ENABLED=true and a verified restorable backup attestation.",
      "Exit status: 0 completed or resumable, 2 inventory blocked, 3 deferred for retry, 1 safety or execution error.",
    ].join("\n"));
    return;
  }

  let parsed;
  try {
    parsed = parseArguments(args);
    if (parsed.apply && process.env.CONTENT_MIGRATION_APPLY_ENABLED !== "true") {
      throw new Error("Apply is not explicitly enabled");
    }
    if (parsed.apply && (!parsed.values.has("--backup-id") || !parsed.values.has("--database-confirmation"))) {
      throw new Error("Apply requires backup and database attestations");
    }
    if (!parsed.apply && parsed.values.size > 0) throw new Error("Apply options require --apply");
  } catch {
    console.error(usage);
    console.error("Migration arguments or safety attestations were refused; no writes were performed.");
    process.exitCode = 1;
    return;
  }

  const prisma = new PrismaClient();
  try {
    if (!parsed.apply) {
      const report = await listContentMigrationInventory(prisma);
      console.log(JSON.stringify(report, null, 2));
      if (report.decision === "NO-GO") process.exitCode = 2;
      return;
    }
    const report = await applyContentMigration(prisma, {
      backupId: parsed.values.get("--backup-id"),
      databaseConfirmation: parsed.values.get("--database-confirmation"),
      batchSize: integerOption(parsed.values, "--batch-size", 25),
      maxBatches: integerOption(parsed.values, "--max-batches", 100),
      cursor: parsed.values.get("--cursor") ?? null,
    });
    console.log(JSON.stringify(report, null, 2));
    if (report.status === "blocked") process.exitCode = 2;
    else if (report.status === "deferred") process.exitCode = 3;
  } catch {
    console.error("Content migration failed; verify the safety attestations and rerun from the last reported cursor.");
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

await main();
