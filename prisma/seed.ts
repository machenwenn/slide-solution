// Dev/test seed: one QA host account used by the local dev server, the smoke
// scripts and the Playwright E2E suite. Idempotent (upsert by email).
// Run with: pnpm db:seed   (requires DATABASE_URL, see .env.example)
import { PrismaClient } from "@prisma/client";

import argon2 from "argon2";

const prisma = new PrismaClient();

export const QA_EMAIL = "qa-tester@admin.com";
// Must be >= 8 chars: the login/register API validates min length 8.
export const QA_PASSWORD = "adminadmin";

async function main() {
  const passwordHash = await argon2.hash(QA_PASSWORD);
  const user = await prisma.user.upsert({
    where: { email: QA_EMAIL },
    update: { passwordHash },
    create: { email: QA_EMAIL, passwordHash },
    select: { id: true, email: true },
  });
  console.log(`Seeded QA account: ${user.email} (password: ${QA_PASSWORD})`);
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
