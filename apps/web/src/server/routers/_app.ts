import { router } from "../trpc";
import { authRouter } from "./auth";
import { decksRouter } from "./decks";

export const appRouter = router({
  auth: authRouter,
  decks: decksRouter,
});

export type AppRouter = typeof appRouter;
