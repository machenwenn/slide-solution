import type { Socket } from "socket.io";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerHostSocket, revokeHostAuthentication, unregisterHostSocket } from "./host-sessions";
import type { RoomRuntime } from "./store";

function room(sessionId: string): RoomRuntime {
  return { sessionId, hostSocketIds: new Set<string>() } as RoomRuntime;
}

function socket(id: string, sessionId: string, role: "host" | "player") {
  const leave = vi.fn().mockResolvedValue(undefined);
  const disconnect = vi.fn();
  const value = {
    id,
    data: { role, sessionId, userId: role === "host" ? "user1" : undefined, authVersion: 0 },
    leave,
    disconnect,
  } as unknown as Socket;
  return { value, leave, disconnect };
}

afterEach(() => {
  revokeHostAuthentication("user1");
  revokeHostAuthentication("user2");
});

describe("host socket revocation", () => {
  it("removes host rights and disconnects only that account's sockets", () => {
    const hostRoom = room("sess1");
    const host = socket("host1", "sess1", "host");
    const otherRoom = room("sess2");
    const otherHost = socket("host2", "sess2", "host");
    const participant = socket("player1", "sess1", "player");
    registerHostSocket(host.value, hostRoom, { userId: "user1", authVersion: 0 });
    registerHostSocket(otherHost.value, otherRoom, { userId: "user2", authVersion: 0 });

    expect(revokeHostAuthentication("user1")).toBe(1);

    expect(hostRoom.hostSocketIds.has("host1")).toBe(false);
    expect(host.value.data).toEqual({});
    expect(host.leave).toHaveBeenCalledWith("session:sess1");
    expect(host.disconnect).toHaveBeenCalledWith(true);
    expect(otherRoom.hostSocketIds.has("host2")).toBe(true);
    expect(otherHost.disconnect).not.toHaveBeenCalled();
    expect(participant.disconnect).not.toHaveBeenCalled();
    unregisterHostSocket("host1");
  });
});
