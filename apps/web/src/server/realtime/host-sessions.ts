import type { Socket } from "socket.io";
import { roomName, type RoomRuntime } from "./store";

interface HostSocketRegistration {
  socket: Socket;
  room: RoomRuntime;
  userId: string;
  authVersion: number;
}

const globalForHostSockets = globalThis as unknown as {
  __hostSocketRegistrations?: Map<string, HostSocketRegistration>;
};
const registrations = globalForHostSockets.__hostSocketRegistrations ?? new Map<string, HostSocketRegistration>();
globalForHostSockets.__hostSocketRegistrations = registrations;

export function registerHostSocket(
  socket: Socket,
  room: RoomRuntime,
  identity: { userId: string; authVersion: number },
): void {
  const previous = registrations.get(socket.id);
  if (previous && previous.room !== room) {
    previous.room.hostSocketIds.delete(socket.id);
    void Promise.resolve(previous.socket.leave(roomName(previous.room.sessionId))).catch(() => undefined);
  }
  registrations.set(socket.id, { socket, room, ...identity });
  room.hostSocketIds.add(socket.id);
}

export function unregisterHostSocket(socketId: string): void {
  registrations.delete(socketId);
}

export function revokeHostAuthentication(userId: string): number {
  let revoked = 0;
  for (const [socketId, registration] of [...registrations]) {
    if (registration.userId !== userId) continue;
    registrations.delete(socketId);
    registration.room.hostSocketIds.delete(socketId);
    const socketData = registration.socket.data as {
      role?: string;
      sessionId?: string;
    };
    if (socketData.role === "host" && socketData.sessionId === registration.room.sessionId) {
      registration.socket.data = {};
    }
    void Promise.resolve(registration.socket.leave(roomName(registration.room.sessionId))).catch(() => undefined);
    registration.socket.disconnect(true);
    revoked += 1;
  }
  return revoked;
}
