// Realtime engine public API. The engine is the only writer of room state
// (ADR 0004): sockets emit intents, the pure machine in @slide-solution/shared
// decides transitions, and these modules execute the effects (broadcasts,
// Postgres, timers).
//
// Layout:
//   context.ts            — socket data, host auth, client IP, rate limiting
//   broadcast-service.ts  — state snapshots + every broadcast (state, results, …)
//   session-engine.ts     — serialized state transitions (applyIntent)
//   effect-runner.ts      — executes the effects of a transition
//   timer-service.ts      — slide timer arming + restart recovery
//   player-controller.ts  — join / rejoin / disconnect
//   answer-service.ts     — player answers (serialized write, auto-lock) + reactions
//   host-controller.ts    — host & viewer hello, intents and actions

export { buildPlayerSnapshot, buildState } from "./broadcast-service";
export { applyCommand, applyIntent } from "./session-engine";
export { resumeRoomTimers } from "./timer-service";
export { handleDisconnect, handlePlayerJoin, handlePlayerRejoin } from "./player-controller";
export { handleAnswer, handleReact } from "./answer-service";
export {
  handleHostAction,
  handleHostHello,
  handleHostIntent,
  handleHostNavigation,
  handleViewerHello,
} from "./host-controller";
