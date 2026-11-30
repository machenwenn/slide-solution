"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import {
  SOCKET_EVENTS,
  type JoinAck,
  type LeaderboardPayload,
  type LobbyUpdatePayload,
  type PlayerSnapshot,
  type QuizSlideData,
  type ResultsPayload,
  type SessionState,
} from "@slide-solution/shared";
import { disconnectSocket, getSocket, rejoinTokenKey } from "@/lib/socket";
import { useServerCountdown } from "@/lib/use-server-countdown";

function PlayPage() {
  const router = useRouter();
  const params = useSearchParams();
  const [pin, setPin] = useState(params.get("pin") ?? "");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<PlayerSnapshot | null>(null);
  const [results, setResults] = useState<ResultsPayload | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload | null>(null);
  const [answered, setAnswered] = useState(false);

  useEffect(() => {
    const socket = getSocket();
    const onState = (s: SessionState) => setState(s as PlayerSnapshot);
    const onResults = (r: ResultsPayload) => setResults(r);
    const onLeaderboard = (l: LeaderboardPayload) => setLeaderboard(l);
    const onLobby = (l: LobbyUpdatePayload) =>
      setState((prev) => (prev ? { ...prev, participants: l.participants } : prev));
    socket.on(SOCKET_EVENTS.STATE, onState);
    socket.on(SOCKET_EVENTS.RESULTS, onResults);
    socket.on(SOCKET_EVENTS.LEADERBOARD, onLeaderboard);
    socket.on(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
    // Reconnect recovery: if we have a token for this pin, rejoin on connect.
    const onConnect = () => {
      const token = pin ? localStorage.getItem(rejoinTokenKey(pin)) : null;
      if (token) {
        socket.emit(SOCKET_EVENTS.PLAYER_REJOIN, { reconnectToken: token }, (ack: JoinAck) => {
          if (ack.ok) setState(ack.state);
        });
      }
    };
    socket.on("connect", onConnect);
    if (socket.connected) onConnect();
    return () => {
      socket.off(SOCKET_EVENTS.STATE, onState);
      socket.off(SOCKET_EVENTS.RESULTS, onResults);
      socket.off(SOCKET_EVENTS.LEADERBOARD, onLeaderboard);
      socket.off(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
      socket.off("connect", onConnect);
      disconnectSocket();
    };
  }, [pin]);

  const countdown = useServerCountdown(state);

  const join = () => {
    setError(null);
    const socket = getSocket();
    socket.emit(
      SOCKET_EVENTS.PLAYER_JOIN,
      { pin: pin.trim(), displayName: displayName.trim() },
      (ack: JoinAck) => {
        if (ack.ok) {
          localStorage.setItem(rejoinTokenKey(ack.state.pin), ack.reconnectToken);
          setState(ack.state);
        } else {
          setError(ack.reason);
        }
      },
    );
  };

  const answer = (optionIndex: number) => {
    if (!state?.slide) return;
    const socket = getSocket();
    socket.emit(
      SOCKET_EVENTS.PLAYER_ANSWER,
      { slideId: state.slide.id, payload: { optionIndex } },
      (ack: { ok: boolean; reason?: string }) => {
        if (ack.ok) setAnswered(true);
        else setError(ack.reason ?? "error");
      },
    );
  };

  if (!state) {
    return (
      <main className="mx-auto max-w-sm p-8">
        <h1 className="text-2xl font-bold">Join a session</h1>
        <div className="mt-4 flex flex-col gap-2">
          <input
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="6-digit PIN"
            inputMode="numeric"
            maxLength={6}
            className="rounded border px-3 py-2"
          />
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Display name"
            maxLength={30}
            className="rounded border px-3 py-2"
          />
          <button
            type="button"
            onClick={join}
            disabled={pin.trim().length !== 6 || !displayName.trim()}
            className="rounded bg-gray-900 px-3 py-2 text-white disabled:opacity-50"
          >
            Join
          </button>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      </main>
    );
  }

  const slide = state.slide;
  const quiz = slide?.type === "quiz" ? (slide.data as QuizSlideData) : null;
  const quizResults = results?.aggregate?.type === "quiz" ? results.aggregate : null;

  return (
    <main className="mx-auto max-w-lg p-8">
      <p className="text-sm text-gray-500">
        PIN {state.pin} — {state.participants.length} player(s) — phase: {state.phase}
        {countdown !== null && ` — ${countdown}s left`}
        {typeof state.self?.score === "number" && ` — your score: ${state.self.score}`}
      </p>

      {state.phase === "lobby" && (
        <p className="mt-6 text-lg">Waiting for the host to start…</p>
      )}

      {state.phase === "show" && slide && (
        <div className="mt-6">
          <h1 className="text-xl font-bold">{slide.title || "Question"}</h1>
          {quiz && (
            <>
              <p className="mt-2 text-lg">{quiz.question}</p>
              <div className="mt-4 flex flex-col gap-2">
                {quiz.options.map((opt, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={answered || state.self?.answeredSlideId === slide.id}
                    onClick={() => answer(i)}
                    className="rounded border px-4 py-3 text-left disabled:opacity-50"
                  >
                    {opt}
                  </button>
                ))}
              </div>
              {(answered || state.self?.answeredSlideId === slide.id) && (
                <p className="mt-3 text-green-700">Answer submitted.</p>
              )}
            </>
          )}
          {slide.type === "content" && (
            <p className="mt-2 whitespace-pre-wrap">{(slide.data as { body?: string }).body}</p>
          )}
        </div>
      )}

      {state.phase === "locked" && <p className="mt-6 text-lg">Answers are closed.</p>}

      {state.phase === "reveal" && quiz && quizResults && (
        <div className="mt-6">
          <h1 className="text-xl font-bold">{quiz.question}</h1>
          <div className="mt-4 flex flex-col gap-2">
            {quiz.options.map((opt, i) => {
              const count = quizResults.counts[i] ?? 0;
              const isCorrect = quizResults.correctIndex === i;
              return (
                <div key={i} className={`rounded border p-3 ${isCorrect ? "border-green-600 bg-green-50" : ""}`}>
                  <div className="flex justify-between">
                    <span>{opt}</span>
                    <span className="text-sm text-gray-600">{count} vote(s)</span>
                  </div>
                  <div className="mt-1 h-2 rounded bg-gray-200">
                    <div
                      className={`h-2 rounded ${isCorrect ? "bg-green-600" : "bg-gray-500"}`}
                      style={{ width: `${quizResults.total > 0 ? (count / quizResults.total) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(state.phase === "results" || state.phase === "podium") && leaderboard && (
        <div className="mt-6">
          <h1 className="text-xl font-bold">Leaderboard</h1>
          <ol className="mt-2 flex flex-col gap-1">
            {leaderboard.entries.map((e) => (
              <li key={e.participantId} className="flex justify-between rounded border px-3 py-1">
                <span>
                  {e.rank}. {e.displayName}
                </span>
                <span className="font-mono">{e.score}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {state.phase === "ended" && <p className="mt-6 text-lg">Thanks for playing!</p>}
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      <p className="mt-6 text-sm text-gray-500">
        <button type="button" onClick={() => router.push("/")} className="underline">
          Home
        </button>
      </p>
    </main>
  );
}

export default function PlayPageWrapper() {
  return (
    <Suspense fallback={<main className="p-8">Loading…</main>}>
      <PlayPage />
    </Suspense>
  );
}
