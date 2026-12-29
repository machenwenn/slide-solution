import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { INPUT_TRANSPORT_MAX_BYTES, SOCKET_EVENTS } from "@slide-solution/shared";
import * as engine from "./engine";

// Attaches Socket.IO to the Next.js HTTP server. Single namespace; roles are
// established by hello/join events and room membership is `session:{sessionId}`.
export function attachRealtime(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    // Same-origin only: the player/host apps are served by this app itself.
    cors: { origin: false },
    maxHttpBufferSize: INPUT_TRANSPORT_MAX_BYTES,
  });

  // The ack callback is always the last argument if it is a function.
  const ackOf = (args: unknown[]) =>
    args.find((a) => typeof a === "function") as ((...a: unknown[]) => void) | undefined;

  io.on("connection", (socket: Socket) => {
    // cors:{origin:false} does NOT stop cross-site WebSocket handshakes —
    // WebSockets are not governed by the CORS mechanism. Browsers always send
    // an Origin header on the upgrade request, so require it to match our own
    // Host (or an explicitly configured extra origin) before accepting.
    const origin = socket.handshake.headers.origin;
    if (origin) {
      const host = socket.handshake.headers.host;
      let sameOrigin = false;
      try {
        sameOrigin = new URL(origin).host === host;
      } catch {
        sameOrigin = false;
      }
      const extraOrigin = process.env.SOCKET_ALLOWED_ORIGIN;
      if (!sameOrigin && !(extraOrigin && origin === extraOrigin)) {
        socket.disconnect(true);
        return;
      }
    }
    socket.on(SOCKET_EVENTS.HOST_HELLO, (...args) =>
      void engine.handleHostHello(io, socket, args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.VIEWER_HELLO, (...args) =>
      void engine.handleViewerHello(io, socket, args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.PLAYER_JOIN, (...args) =>
      void engine.handlePlayerJoin(io, socket, args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.PLAYER_REJOIN, (...args) =>
      void engine.handlePlayerRejoin(io, socket, args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.PLAYER_ANSWER, (...args) =>
      void engine.handleAnswer(io, socket, args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.PLAYER_REACT, (...args) =>
      void engine.handleReact(io, socket, args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.HOST_START, (...args) =>
      void engine.handleHostIntent(io, socket, "start", args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.HOST_NEXT, (...args) =>
      void engine.handleHostIntent(io, socket, "next", args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.HOST_NAVIGATE, (...args) =>
      void engine.handleHostNavigation(io, socket, args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.HOST_LOCK, (...args) =>
      void engine.handleHostIntent(io, socket, "lock", args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.HOST_REVEAL, (...args) =>
      void engine.handleHostIntent(io, socket, "reveal", args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.HOST_END, (...args) =>
      void engine.handleHostIntent(io, socket, "end", args[0], ackOf(args)));
    socket.on(SOCKET_EVENTS.HOST_ACTION, (...args) =>
      void engine.handleHostAction(io, socket, args[0], ackOf(args)));
    socket.on("disconnect", () => engine.handleDisconnect(io, socket));
  });

  return io;
}
