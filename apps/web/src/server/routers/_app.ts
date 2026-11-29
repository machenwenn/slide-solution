import { router } from "../trpc";
import { authRouter } from "./auth";
import { decksRouter } from "./decks";
import { sessionsRouter } from "./sessions";

export const appRouter = router({
  auth: authRouter,
  decks: decksRouter,
  sessions: sessionsRouter,
});

export type AppRouter = typeof appRouter;
