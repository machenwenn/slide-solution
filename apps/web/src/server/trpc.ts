import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { z, ZodError } from "zod";
import { clientIpFromHeaders } from "./rate-limit";
import { getSessionUser } from "./session";

export const createTRPCContext = async (opts?: { req?: Request }) => {
  const user = await getSessionUser();
  // Behind nginx, X-Forwarded-For carries the real client IP (we set it in the
  // nginx config); direct connections fall back to "unknown".
  const ip = opts?.req ? clientIpFromHeaders(opts.req.headers) : "unknown";
  return { user, ip };
};

const t = initTRPC.context<typeof createTRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError ? z.treeifyError(error.cause) : null,
      },
    };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});
