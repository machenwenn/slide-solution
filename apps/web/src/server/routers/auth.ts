import { TRPCError } from "@trpc/server";
import argon2 from "argon2";
import { z } from "zod";
import { prisma } from "../db";
import { getRateLimiter, RATE_LIMITS } from "../rate-limit";
import { clearSessionCookie, setSessionCookie } from "../session";
import { protectedProcedure, publicProcedure, router } from "../trpc";

const credentialsSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
});

/** Rate limit for credential attempts (per IP); shared by login and register. */
async function checkAuthRateLimit(ip: string): Promise<void> {
  const limiter = await getRateLimiter();
  const rl = await limiter.check("auth", ip, RATE_LIMITS.auth.limit, RATE_LIMITS.auth.windowMs);
  if (!rl.allowed) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Too many attempts, try again later",
    });
  }
}

export const authRouter = router({
  register: publicProcedure.input(credentialsSchema).mutation(async ({ ctx, input }) => {
    await checkAuthRateLimit(ctx.ip);
    const existing = await prisma.user.findUnique({
      where: { email: input.email },
    });
    if (existing) {
      throw new TRPCError({ code: "CONFLICT", message: "Email already registered" });
    }
    const passwordHash = await argon2.hash(input.password);
    const user = await prisma.user.create({
      data: { email: input.email, passwordHash },
      select: { id: true, email: true },
    });
    await setSessionCookie(user.id);
    return { user };
  }),

  login: publicProcedure.input(credentialsSchema).mutation(async ({ ctx, input }) => {
    await checkAuthRateLimit(ctx.ip);
    const user = await prisma.user.findUnique({
      where: { email: input.email },
    });
    // Same error for unknown email and wrong password (no user enumeration).
    if (!user) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid credentials" });
    }
    const valid = await argon2.verify(user.passwordHash, input.password);
    if (!valid) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid credentials" });
    }
    await setSessionCookie(user.id);
    return { user: { id: user.id, email: user.email } };
  }),

  logout: protectedProcedure.mutation(async () => {
    await clearSessionCookie();
    return { ok: true as const };
  }),

  me: publicProcedure.query(({ ctx }) => ({ user: ctx.user })),
});
