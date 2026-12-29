import { PrismaClient } from "@prisma/client";
import { listMediaMetadataInventory } from "../../apps/web/src/server/media/lifecycle.ts";

const prisma = new PrismaClient();

try {
  const rows = await listMediaMetadataInventory(prisma);
  const incomplete = rows.filter((row) =>
    row.state !== "ready" ||
    !row.hasStorageKey ||
    row.width === null ||
    row.height === null ||
    row.width <= 0 ||
    row.height <= 0 ||
    row.size <= 0,
  );
  console.log(JSON.stringify({
    total: rows.length,
    incompleteCount: incomplete.length,
    incomplete: incomplete.map((row) => ({
      id: row.id,
      ownerId: row.ownerId,
      state: row.state,
      width: row.width,
      height: row.height,
      mime: row.mime,
      size: row.size,
      hasStorageKey: row.hasStorageKey,
      slideReferences: row.slideReferences,
      sessionReferences: row.sessionReferences,
    })),
  }, null, 2));
} finally {
  await prisma.$disconnect();
}
