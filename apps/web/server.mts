// Custom server entry: Next.js HTTP handler + Socket.IO on the same port.
// Run with tsx: `tsx watch server.ts dev` (development) or `tsx server.ts`
// (production, expects `next build` output). Plain process under systemd.

async function main() {
  const dev = process.argv.includes("dev");
  // NODE_ENV is read-only in @types/node; set it before importing next.
  Object.assign(process.env, { NODE_ENV: dev ? "development" : "production" });

  // Next's CLI normally loads this baseline (sets globalThis.AsyncLocalStorage);
  // a custom server must load it before importing next. Kept non-literal on
  // purpose: Next ships no module declaration for this side-effect file.
  const baseline = "next/dist/server/node-environment-baseline";
  await import(baseline);

  const { createServer } = await import("node:http");
  const next = (await import("next")).default;
  const { attachRealtime } = await import("./src/server/realtime/socket");
  const { recoverRooms } = await import("./src/server/realtime/store");
  const { resumeRoomTimers } = await import("./src/server/realtime/engine");
  const { reapStaleSessions, startSessionJanitor } = await import("./src/server/realtime/janitor");

  const port = Number(process.env.PORT ?? 3001);
  const hostname = process.env.HOSTNAME ?? "localhost";

  const app = next({ dev, hostname, port });
  await app.prepare();

  const server = createServer((req, res) => {
    void app.getRequestHandler()(req, res);
  });

  const io = attachRealtime(server);
  // Reap sessions that were never ended before recovering: a stale session
  // must not be rebuilt into memory just to be dropped again afterwards.
  const reaped = await reapStaleSessions().catch((err: unknown) => {
    console.error("[server] initial stale-session reap failed:", err);
    return -1;
  });
  const recovered = await recoverRooms();
  resumeRoomTimers(io);
  startSessionJanitor();

  server.listen(port, hostname, () => {
    console.log(
      `[server] ready on http://${hostname}:${port} (dev=${dev}, recoveredRooms=${recovered}, reapedStale=${reaped})`,
    );
  });
}

void main();
