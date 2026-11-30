"use client";

import { use, useEffect, useState } from "react";
import {
  SOCKET_EVENTS,
  type LeaderboardPayload,
  type LobbyUpdatePayload,
  type PodiumPayload,
  type QuizSlideData,
  type ResultsPayload,
  type SessionState,
  type ViewerHelloAck,
} from "@slide-solution/shared";
import { disconnectSocket, getSocket } from "@/lib/socket";
import { useServerCountdown } from "@/lib/use-server-countdown";

// Projector / big-screen view: read-only, joins the room as a viewer.
export default function ProjectorPage({
  params,
}: {
  params: Promise<{ pin: string }>;
}) {
  const { pin } = use(params);
  const [state, setState] = useState<SessionState | null>(null);
  const [results, setResults] = useState<ResultsPayload | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload | null>(null);
  const [podium, setPodium] = useState<PodiumPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const socket = getSocket();
    socket.emit(SOCKET_EVENTS.VIEWER_HELLO, { pin }, (ack: ViewerHelloAck) => {
      if (ack.ok) setState(ack.state);
      else setError(ack.reason);
    });
    const onState = (s: SessionState) => setState(s);
    const onLobby = (l: LobbyUpdatePayload) =>
      setState((prev) => (prev ? { ...prev, participants: l.participants } : prev));
    socket.on(SOCKET_EVENTS.STATE, onState);
    socket.on(SOCKET_EVENTS.RESULTS, setResults);
    socket.on(SOCKET_EVENTS.LEADERBOARD, setLeaderboard);
    socket.on(SOCKET_EVENTS.PODIUM, setPodium);
    socket.on(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
    return () => {
      socket.off(SOCKET_EVENTS.STATE, onState);
      socket.off(SOCKET_EVENTS.RESULTS, setResults);
      socket.off(SOCKET_EVENTS.LEADERBOARD, setLeaderboard);
      socket.off(SOCKET_EVENTS.PODIUM, setPodium);
      socket.off(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
      disconnectSocket();
    };
  }, [pin]);

  const countdown = useServerCountdown(state);

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center p-8">
        <p className="text-xl text-red-600">Session not found: {error}</p>
      </main>
    );
  }
  if (!state) {
    return (
      <main className="flex min-h-screen items-center justify-center p-8">
        <p className="text-xl">Connecting to session {pin}…</p>
      </main>
    );
  }

  const slide = state.slide;
  const quiz = slide?.type === "quiz" ? (slide.data as QuizSlideData) : null;
  const quizResults = results?.aggregate?.type === "quiz" ? results.aggregate : null;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-8 text-center">
      {state.phase === "lobby" && (
        <>
          <p className="text-2xl text-gray-600">Join at</p>
          <p className="mt-2 text-7xl font-mono font-bold tracking-widest">{state.pin}</p>
          <p className="mt-6 text-xl">
            {state.participants.length} player(s) in the lobby
          </p>
          <ul className="mt-2 flex flex-wrap justify-center gap-2">
            {state.participants.map((p) => (
              <li key={p.id} className="rounded border px-2 py-1 text-sm">
                {p.displayName}
              </li>
            ))}
          </ul>
        </>
      )}

      {(state.phase === "show" || state.phase === "locked") && slide && (
        <>
          <h1 className="text-4xl font-bold">{slide.title || (quiz ? quiz.question : "")}</h1>
          {countdown !== null && (
            <p className="mt-4 text-3xl font-mono">{countdown}s</p>
          )}
          {quiz && (
            <div className="mt-8 grid w-full max-w-2xl grid-cols-2 gap-4">
              {quiz.options.map((opt, i) => (
                <div key={i} className="rounded border px-6 py-8 text-2xl">
                  {opt}
                </div>
              ))}
            </div>
          )}
          {slide.type === "content" && (
            <p className="mt-6 whitespace-pre-wrap text-2xl">
              {(slide.data as { body?: string }).body}
            </p>
          )}
          {state.phase === "locked" && (
            <p className="mt-8 text-xl text-gray-600">Answers closed…</p>
          )}
        </>
      )}

      {state.phase === "reveal" && quiz && quizResults && (
        <>
          <h1 className="text-4xl font-bold">{quiz.question}</h1>
          <div className="mt-8 flex w-full max-w-2xl flex-col gap-3">
            {quiz.options.map((opt, i) => {
              const count = quizResults.counts[i] ?? 0;
              const isCorrect = quizResults.correctIndex === i;
              return (
                <div key={i} className="text-left">
                  <div className="flex justify-between text-xl">
                    <span>
                      {opt} {isCorrect && "✓"}
                    </span>
                    <span>{count}</span>
                  </div>
                  <div className="mt-1 h-4 rounded bg-gray-200">
                    <div
                      className={`h-4 rounded ${isCorrect ? "bg-green-600" : "bg-blue-500"}`}
                      style={{ width: `${quizResults.total > 0 ? (count / quizResults.total) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {state.phase === "results" && leaderboard && (
        <>
          <h1 className="text-4xl font-bold">Leaderboard</h1>
          <ol className="mt-6 flex w-full max-w-xl flex-col gap-2">
            {leaderboard.entries.map((e) => (
              <li key={e.participantId} className="flex justify-between rounded border px-4 py-2 text-xl">
                <span>
                  {e.rank}. {e.displayName}
                </span>
                <span className="font-mono">{e.score}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      {state.phase === "podium" && podium && (
        <>
          <h1 className="text-4xl font-bold">Podium</h1>
          <ol className="mt-6 flex w-full max-w-xl flex-col gap-2">
            {podium.top.map((e) => (
              <li key={e.participantId} className="flex justify-between rounded border px-4 py-3 text-2xl">
                <span>
                  {e.rank}. {e.displayName}
                </span>
                <span className="font-mono">{e.score}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      {state.phase === "ended" && <p className="text-4xl font-bold">Thank you!</p>}
    </main>
  );
}
