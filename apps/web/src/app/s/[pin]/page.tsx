"use client";

import { QRCodeSVG } from "qrcode.react";
import { SpinnerWheel } from "@slide-solution/ui";
import { use, useEffect, useMemo, useState } from "react";
import {
  t,  SOCKET_EVENTS,
  type LeaderboardPayload,
  type LobbyUpdatePayload,
  type OpenTextAnswerView,
  type PodiumPayload,
  type PollSlideData,
  type QuizSlideData,
  type ResultsPayload,
  type SessionState,
  buildWheelSegments,
  type SpinResultPayload,
  type ViewerHelloAck,
  type WordCloudEntry,
  type WordCloudSlideData,
  type OpenTextSlideData,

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
  // Join URL for the QR code, built client-side from our own origin only.
  const [joinUrl, setJoinUrl] = useState("");
  // Spinner wheel: the server picks the winner, we only animate the wheel.
  const [spinResult, setSpinResult] = useState<SpinResultPayload | null>(null);

  useEffect(() => {
    setJoinUrl(`${window.location.origin}/play?pin=${pin}`);
  }, [pin]);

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
    socket.on(SOCKET_EVENTS.SPIN_RESULT, setSpinResult);
    return () => {
      socket.off(SOCKET_EVENTS.STATE, onState);
      socket.off(SOCKET_EVENTS.RESULTS, setResults);
      socket.off(SOCKET_EVENTS.LEADERBOARD, setLeaderboard);
      socket.off(SOCKET_EVENTS.PODIUM, setPodium);
      socket.off(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
      socket.off(SOCKET_EVENTS.SPIN_RESULT, setSpinResult);
      disconnectSocket();
    };
  }, [pin]);

  const countdown = useServerCountdown(state);

  // Reset the wheel result when the slide on screen changes.
  const slideId = state?.slide?.id;
  useEffect(() => {
    setSpinResult(null);
  }, [slideId]);

  // Same segments (and colors) on every screen: built from the shared
  // participant list. The server draws the winner; we only map it to an index.
  const wheelSegments = useMemo(
    () => buildWheelSegments(state?.participants ?? []),
    [state?.participants],
  );
  const wheelTarget =
    spinResult && state?.slide && spinResult.slideId === state.slide.id
      ? wheelSegments.findIndex((seg) => seg.id === spinResult.winnerId)
      : null;

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center p-8">
        <p className="text-xl text-red-600">{t("s.not_found", { reason: error })}</p>
      </main>
    );
  }
  if (!state) {
    return (
      <main className="flex min-h-screen items-center justify-center p-8">
        <p className="text-xl">{t("s.connecting", { pin })}</p>
      </main>
    );
  }

  const slide = state.slide;
  const quiz = slide?.type === "quiz" ? (slide.data as QuizSlideData) : null;
  const poll = slide?.type === "poll" ? (slide.data as PollSlideData) : null;
  const wc = slide?.type === "wordcloud" ? (slide.data as WordCloudSlideData) : null;
  const ot = slide?.type === "opentext" ? (slide.data as OpenTextSlideData) : null;
  const quizResults = results?.aggregate?.type === "quiz" ? results.aggregate : null;
  const pollResults = results?.aggregate?.type === "poll" ? results.aggregate : null;
  const wcResults = results?.aggregate?.type === "wordcloud" ? results.aggregate : null;
  const wall = results?.answers ?? null;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-4 text-center sm:p-8">
      {state.phase === "lobby" && (
        <>
          <p className="text-2xl text-gray-600">{t("s.join_at")}</p>
          <p className="mt-2 text-6xl font-mono font-bold tracking-widest sm:text-8xl">{state.pin}</p>
          {joinUrl && (
            <>
              <div className="mt-6 rounded bg-white p-3">
                <QRCodeSVG value={joinUrl} size={192} level="M" />
              </div>
              <p className="mt-2 break-all text-sm text-gray-500">{joinUrl}</p>
            </>
          )}
          <p className="mt-6 text-xl">
            {t("s.in_lobby", { count: state.participants.length })}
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
          <h1 className="text-3xl font-bold sm:text-5xl">{slide.title || (quiz ? quiz.question : "")}</h1>
          {countdown !== null && (
            <p className="mt-4 text-3xl font-mono">{countdown}s</p>
          )}
          {quiz && (
            <div className="mt-8 grid w-full max-w-2xl grid-cols-2 gap-4">
              {quiz.options.map((opt, i) => (
                <div key={i} className="rounded border px-4 py-6 text-lg sm:px-6 sm:py-8 sm:text-2xl">
                  {opt}
                </div>
              ))}
            </div>
          )}
          {poll && (
            <>
              <p className="mt-6 text-xl sm:text-2xl">{poll.question}</p>
              <div className="mt-8 grid w-full max-w-2xl grid-cols-2 gap-4">
                {poll.options.map((opt, i) => (
                  <div key={i} className="rounded border px-4 py-6 text-lg sm:px-6 sm:py-8 sm:text-2xl">
                    {opt}
                  </div>
                ))}
              </div>
            </>
          )}
          {wc && (
            <>
              <p className="mt-6 text-xl sm:text-2xl">{wc.prompt}</p>
              {wcResults && <WordCloud entries={wcResults.entries} />}
            </>
          )}
          {ot && (
            <>
              <p className="mt-6 text-xl sm:text-2xl">{ot.prompt}</p>
              {wall && wall.length > 0 && <AnswerWall answers={wall} />}
            </>
          )}
          {slide.type === "content" && (
            <p className="mt-6 whitespace-pre-wrap text-2xl">
              {(slide.data as { body?: string }).body}
            </p>
          )}
          {slide.type === "spinner" && (
            <div className="mt-8 flex flex-col items-center">
              {wheelSegments.length > 0 && (
                <SpinnerWheel
                  segments={wheelSegments}
                  targetIndex={wheelTarget === -1 ? null : wheelTarget}
                  spinKey={spinResult && spinResult.slideId === slide.id ? spinResult.spunAt : null}
                  size={340}
                />
              )}
              {spinResult && spinResult.slideId === slide.id && (
                <p className="mt-6 text-3xl font-bold text-green-700">
                  {t("s.winner", { name: spinResult.winnerName })}
                </p>
              )}
            </div>
          )}
          {state.phase === "locked" && (
            <p className="mt-8 text-xl text-gray-600">{t("s.answers_closed")}</p>
          )}
        </>
      )}

      {state.phase === "reveal" && quiz && quizResults && (
        <>
          <h1 className="text-3xl font-bold sm:text-5xl">{quiz.question}</h1>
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

      {state.phase === "reveal" && poll && pollResults && (
        <>
          <h1 className="text-4xl font-bold">{poll.question}</h1>
          <div className="mt-8 flex w-full max-w-2xl flex-col gap-3">
            {poll.options.map((opt, i) => {
              const count = pollResults.counts[i] ?? 0;
              return (
                <div key={i} className="text-left">
                  <div className="flex justify-between text-xl">
                    <span>{opt}</span>
                    <span>{count}</span>
                  </div>
                  <div className="mt-1 h-4 rounded bg-gray-200">
                    <div
                      className="h-4 rounded bg-blue-500"
                      style={{ width: `${pollResults.total > 0 ? (count / pollResults.total) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {state.phase === "reveal" && wc && wcResults && (
        <>
          <h1 className="text-4xl font-bold">{wc.prompt}</h1>
          <WordCloud entries={wcResults.entries} />
        </>
      )}

      {state.phase === "reveal" && wall && wall.length > 0 && (
        <>
          <h1 className="text-4xl font-bold">Answers</h1>
          <AnswerWall answers={wall} />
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

function WordCloud({ entries }: { entries: WordCloudEntry[] }) {
  const max = Math.max(1, ...entries.map((e) => e.count));
  return (
    <div className="mt-8 flex flex-wrap items-baseline justify-center gap-3">
      {entries.map((e) => (
        <span
          key={e.word.toLowerCase()}
          className="rounded border px-3 py-1"
          style={{ fontSize: `${1 + (e.count / max) * 2}rem` }}
        >
          {e.word}
        </span>
      ))}
    </div>
  );
}

function AnswerWall({ answers }: { answers: OpenTextAnswerView[] }) {
  return (
    <ul className="mt-6 flex w-full max-w-2xl flex-col gap-2">
      {answers.map((a) => (
        <li
          key={a.id}
          className={`rounded border p-3 text-left text-xl ${
            a.highlighted ? "border-yellow-500 bg-yellow-50" : ""
          }`}
        >
          {a.text}
          <span className="mt-1 block text-sm text-gray-500">— {a.displayName}</span>
        </li>
      ))}
    </ul>
  );
}
