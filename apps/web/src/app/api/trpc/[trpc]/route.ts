import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "@/server/routers/_app";
import { boundTrpcRequest } from "@/server/http-input";
import { createTRPCContext } from "@/server/trpc";

const handler = async (req: Request) => {
  const bounded = await boundTrpcRequest(req);
  if (bounded instanceof Response) return bounded;
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: bounded,
    router: appRouter,
    createContext: createTRPCContext,
  });
};

export { handler as GET, handler as POST };
