"use client";

import { io, type Socket } from "socket.io-client";
import { SOCKET_EVENTS } from "@slide-solution/shared";

// Same-origin Socket.IO client (the app serves both HTTP and /socket.io).
let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    socket = io({ path: "/socket.io", transports: ["websocket", "polling"] });
  }
  return socket;
}

export function disconnectSocket(): void {
  socket?.disconnect();
  socket = null;
}

export { SOCKET_EVENTS };

export function rejoinTokenKey(pin: string): string {
  return `slide_solution_rejoin_${pin}`;
}
