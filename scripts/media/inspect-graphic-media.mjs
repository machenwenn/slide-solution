import { PrismaClient } from "@prisma/client";
import { inspectGraphicMediaConcordance } from "../../apps/web/src/server/graphic-media.ts";

const prisma = new PrismaClient();

try {
  const report = await inspectGraphicMediaConcordance(prisma);
  console.log(JSON.stringify(report, null, 2));
  if (Object.values(report).some((count) => count > 0)) process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
