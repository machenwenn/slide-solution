import { randomUUID } from "node:crypto";

const HOST_COMMAND_EVENTS = new Set([
  "host:start",
  "host:next",
  "host:navigate",
  "host:reveal",
  "host:lock",
  "host:end",
  "host:action",
]);

function wireRevision(socket) {
  if (socket.__presentationContractWired) return;
  socket.__presentationContractWired = true;
  socket.navigationRevision = 0;
  socket.on("state", (state) => {
    if (Number.isInteger(state?.navigationRevision)) {
      socket.navigationRevision = state.navigationRevision;
    }
  });
}

export function contractPayload(socket, event, payload) {
  wireRevision(socket);
  if (HOST_COMMAND_EVENTS.has(event)) {
    return {
      ...(payload ?? {}),
      commandId: payload?.commandId ?? randomUUID(),
      navigationRevision: payload?.navigationRevision ?? socket.navigationRevision,
    };
  }
  if (event === "player:answer") {
    return {
      ...(payload ?? {}),
      navigationRevision: payload?.navigationRevision ?? socket.navigationRevision,
    };
  }
  return payload;
}

export function rememberContractState(socket, ack) {
  if (Number.isInteger(ack?.state?.navigationRevision)) {
    socket.navigationRevision = ack.state.navigationRevision;
  }
  if (Number.isInteger(ack?.navigationRevision)) {
    socket.navigationRevision = ack.navigationRevision;
  }
  return ack;
}
