"use client";

import { QRCodeSVG } from "qrcode.react";
import { use, useEffect, useRef, useState } from "react";
import {
  SOCKET_EVENTS,
  type LeaderboardPayload,
  type LobbyUpdatePayload,
  type OpenTextAnswerView,
  type PodiumPayload,
  type PollSlideData,
  type QuizSlideData,
  type ResultsPayload,
  type SessionState,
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
  const [rotation, setRotation] = useState(0);
  const rotRef = useRef(0);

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

  // Reset the wheel when the slide on screen changes.
  const slideId = state?.slide?.id;
  useEffect(() => {
    rotRef.current = 0;
    setRotation(0);
    setSpinResult(null);
  }, [slideId]);

  // Animate to the server-drawn winner: pointer fixed at the top, so rotate
  // the wheel so the winner's segment center lands under it (plus full turns).
  useEffect(() => {
    if (!spinResult || !state?.slide || spinResult.slideId !== state.slide.id) return;
    const names = state.participants;
    if (names.length === 0) return;
    const idx = names.findIndex((p) => p.id === spinResult.winnerId);
    if (idx < 0) return;
    const seg = 360 / names.length;
    const targetMod = (((-(idx * seg + seg / 2)) % 360) + 360) % 360;
    const currentMod = ((rotRef.current % 360) + 360) % 360;
    let delta = targetMod - currentMod;
    if (delta <= 0) delta += 360;
    rotRef.current += 5 * 360 + delta;
    setRotation(rotRef.current);
  }, [spinResult, state]);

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
  const poll = slide?.type === "poll" ? (slide.data as PollSlideData) : null;
  const wc = slide?.type === "wordcloud" ? (slide.data as WordCloudSlideData) : null;
  const ot = slide?.type === "opentext" ? (slide.data as OpenTextSlideData) : null;
  const quizResults = results?.aggregate?.type === "quiz" ? results.aggregate : null;
  const pollResults = results?.aggregate?.type === "poll" ? results.aggregate : null;
  const wcResults = results?.aggregate?.type === "wordcloud" ? results.aggregate : null;
  const wall = results?.answers ?? null;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-8 text-center">
      {state.phase === "lobby" && (
        <>
          <p className="text-2xl text-gray-600">Join at</p>
          <p className="mt-2 text-7xl font-mono font-bold tracking-widest">{state.pin}</p>
          {joinUrl && (
            <>
              <div className="mt-6 rounded bg-white p-3">
                <QRCodeSVG value={joinUrl} size={192} level="M" />
              </div>
              <p className="mt-2 break-all text-sm text-gray-500">{joinUrl}</p>
            </>
          )}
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
          {poll && (
            <>
              <p className="mt-6 text-2xl">{poll.question}</p>
              <div className="mt-8 grid w-full max-w-2xl grid-cols-2 gap-4">
                {poll.options.map((opt, i) => (
                  <div key={i} className="rounded border px-6 py-8 text-2xl">
                    {opt}
                  </div>
                ))}
              </div>
            </>
          )}
          {wc && (
            <>
              <p className="mt-6 text-2xl">{wc.prompt}</p>
              {wcResults && <WordCloud entries={wcResults.entries} />}
            </>
          )}
          {ot && (
            <>
              <p className="mt-6 text-2xl">{ot.prompt}</p>
              {wall && wall.length > 0 && <AnswerWall answers={wall} />}
            </>
          )}
          {slide.type === "content" && (
            <p className="mt-6 whitespace-pre-wrap text-2xl">
              {(slide.data as { body?: string }).body}
            </p>
          )}
          {slide.type === "spinner" && (
            <SpinnerWheel
              names={state.participants.map((p) => ({ id: p.id, name: p.displayName }))}
              rotation={rotation}
              winnerName={
                spinResult && spinResult.slideId === slide.id ? spinResult.winnerName : null
              }
            />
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

const WHEEL_COLORS = [
  "#f87171",
  "#fbbf24",
  "#34d399",
  "#60a5fa",
  "#a78bfa",
  "#f472b6",
  "#fb923c",
  "#22d3ee",
];

// Purely presentational: the winner was already drawn server-side, this only
// spins the wheel so the winning segment ends under the fixed top pointer.
function SpinnerWheel({
  names,
  rotation,
  winnerName,
}: {
  names: { id: string; name: string }[];
  rotation: number;
  winnerName: string | null;
}) {
  const seg = names.length > 0 ? 360 / names.length : 360;
  const background =
    names.length > 0
      ? `conic-gradient(${names
          .map((_, i) => `${WHEEL_COLORS[i % WHEEL_COLORS.length]} ${i * seg}deg ${(i + 1) * seg}deg`)
          .join(", ")})`
      : "#e5e7eb";
  return (
    <div className="mt-8 flex flex-col items-center">
      <div className="relative" style={{ width: 320, height: 320 }}>
        <div className="absolute -top-3 left-1/2 z-10 -translate-x-1/2 text-3xl text-gray-900">
          ▼
        </div>
        <div
          className="h-full w-full rounded-full border-4 border-gray-900 transition-transform duration-[4000ms] ease-out"
          style={{ transform: `rotate(${rotation}deg)`, background }}
        >
          {names.map((p, i) => (
            <span
              key={p.id}
              className="absolute left-1/2 top-1/2 origin-center text-sm font-semibold text-gray-900"
              style={{
                transform: `rotate(${i * seg + seg / 2}deg) translate(105px, -50%)`,
              }}
            >
              {p.name}
            </span>
          ))}
        </div>
        <div className="absolute left-1/2 top-1/2 h-10 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-gray-900 bg-white" />
      </div>
      {winnerName && (
        <p className="mt-6 text-3xl font-bold text-green-700">Winner: {winnerName}</p>
      )}
    </div>
  );
}
