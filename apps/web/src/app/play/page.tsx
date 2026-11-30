"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import {
  t,  SOCKET_EVENTS,
  type JoinAck,
  type LeaderboardPayload,
  type LobbyUpdatePayload,
  type OpenTextAnswerView,
  type OpenTextSlideData,
  type PlayerSnapshot,
  type PollSlideData,
  type QuizSlideData,
  type ResultsPayload,
  type SessionState,
  type SpinResultPayload,
  type WordCloudSlideData,
  type WordCloudEntry,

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
  const [word, setWord] = useState("");
  const [text, setText] = useState("");
  const [spinResult, setSpinResult] = useState<SpinResultPayload | null>(null);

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
    socket.on(SOCKET_EVENTS.SPIN_RESULT, setSpinResult);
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
      socket.off(SOCKET_EVENTS.SPIN_RESULT, setSpinResult);
      socket.off("connect", onConnect);
      disconnectSocket();
    };
  }, [pin]);

  const countdown = useServerCountdown(state);

  // Reset the local "answered" flag whenever the slide on screen changes,
  // so a new question is answerable (the bug: flag stayed true across slides).
  const slideId = state?.slide?.id;
  useEffect(() => {
    setAnswered(false);
    setWord("");
    setText("");
    setSpinResult(null);
  }, [slideId]);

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

  const answer = (payload: unknown) => {
    if (!state?.slide) return;
    const socket = getSocket();
    socket.emit(
      SOCKET_EVENTS.PLAYER_ANSWER,
      { slideId: state.slide.id, payload },
      (ack: { ok: boolean; reason?: string }) => {
        if (ack.ok) setAnswered(true);
        else setError(ack.reason ?? "error");
      },
    );
  };

  if (!state) {
    return (
      <main className="mx-auto max-w-sm p-4 sm:p-8">
        <h1 className="text-2xl font-bold">{t("play.join_title")}</h1>
        <div className="mt-4 flex flex-col gap-2">
          <input
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder={t("play.pin_placeholder")}
            inputMode="numeric"
            maxLength={6}
            className="rounded border px-3 py-3"
          />
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={t("play.name_placeholder")}
            maxLength={30}
            className="rounded border px-3 py-3"
          />
          <button
            type="button"
            onClick={join}
            disabled={pin.trim().length !== 6 || !displayName.trim()}
            className="rounded bg-gray-900 px-3 py-3 text-white disabled:opacity-50"
          >
            {t("play.join")}
          </button>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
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
    <main className="mx-auto max-w-lg p-4 sm:p-8">
      <p className="text-sm text-gray-500">
        {t("play.status_line", { pin: state.pin, count: state.participants.length, phase: state.phase })}
        {countdown !== null && ` ${t("play.time_left", { count: countdown })}`}
        {typeof state.self?.score === "number" && ` ${t("play.your_score", { score: state.self.score })}`}
      </p>

      {state.phase === "lobby" && (
        <p className="mt-6 text-lg">{t("play.waiting")}</p>
      )}

      {state.phase === "show" && slide && (
        <div className="mt-6">
          <h1 className="text-xl font-bold">{slide.title || t("play.question_fallback")}</h1>
          {quiz && (
            <>
              <p className="mt-2 text-lg">{quiz.question}</p>
              <div className="mt-4 flex flex-col gap-2">
                {quiz.options.map((opt, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={
                      answered || state.self?.answeredSlideId === slide.id
                    }
                    onClick={() => answer({ optionIndex: i })}
                    className="rounded border px-4 py-4 text-left text-lg disabled:opacity-50"
                  >
                    {opt}
                  </button>
                ))}
              </div>
              {(answered || state.self?.answeredSlideId === slide.id) && (
                <p className="mt-3 text-green-700">{t("play.answer_submitted")}</p>
              )}
            </>
          )}
          {poll && (
            <>
              <p className="mt-2 text-lg">{poll.question}</p>
              <div className="mt-4 flex flex-col gap-2">
                {poll.options.map((opt, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => answer({ optionIndex: i })}
                    className="rounded border px-4 py-4 text-left text-lg"
                  >
                    {opt}
                  </button>
                ))}
              </div>
              <p className="mt-3 text-sm text-gray-500">
                {t("play.change_vote")}
              </p>
            </>
          )}
          {wc && (
            <div className="mt-4">
              <p className="text-lg">{wc.prompt}</p>
              <form
                className="mt-2 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const w = word.trim();
                  if (w) {
                    answer({ words: [w] });
                    setWord("");
                  }
                }}
              >
                <input
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                  maxLength={30}
                  placeholder={t("play.word_placeholder")}
                  className="flex-1 rounded border px-3 py-3"
                />
                <button
                  type="submit"
                  className="rounded bg-gray-900 px-3 py-3 text-white"
                >
                  {t("play.add")}
                </button>
              </form>
              {wcResults && wcResults.entries.length > 0 && (
                <WordCloud entries={wcResults.entries} />
              )}
            </div>
          )}
          {ot && (
            <div className="mt-4">
              <p className="text-lg">{ot.prompt}</p>
              <form
                className="mt-2 flex flex-col gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const t = text.trim();
                  if (t) {
                    answer({ text: t });
                    setText("");
                  }
                }}
              >
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={280}
                  rows={3}
                  className="rounded border px-3 py-3"
                />
                <button
                  type="submit"
                  className="self-start rounded bg-gray-900 px-3 py-3 text-white"
                >
                  {t("play.submit")}
                </button>
              </form>
              {wall && wall.length > 0 && <AnswerWall answers={wall} />}
            </div>
          )}
          {slide.type === "content" && (
            <p className="mt-2 whitespace-pre-wrap">{(slide.data as { body?: string }).body}</p>
          )}
          {slide.type === "spinner" && (
            <div className="mt-4 text-center">
              <p className="text-lg">{t("play.watch_wheel")}</p>
              {spinResult && spinResult.slideId === slide.id && (
                <p className="mt-4 text-2xl font-bold text-green-700">
                  {t("play.winner", { name: spinResult.winnerName })}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {state.phase === "locked" && <p className="mt-6 text-lg">{t("play.locked")}</p>}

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
                    <span className="text-sm text-gray-600">{t("play.votes", { count })}</span>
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

      {state.phase === "reveal" && poll && pollResults && (
        <div className="mt-6">
          <h1 className="text-xl font-bold">{poll.question}</h1>
          <div className="mt-4 flex flex-col gap-2">
            {poll.options.map((opt, i) => {
              const count = pollResults.counts[i] ?? 0;
              return (
                <div key={i} className="rounded border p-3">
                  <div className="flex justify-between">
                    <span>{opt}</span>
                    <span className="text-sm text-gray-600">{t("play.votes", { count })}</span>
                  </div>
                  <div className="mt-1 h-2 rounded bg-gray-200">
                    <div
                      className="h-2 rounded bg-blue-500"
                      style={{ width: `${pollResults.total > 0 ? (count / pollResults.total) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {state.phase === "reveal" && wc && wcResults && (
        <div className="mt-6">
          <h1 className="text-xl font-bold">{wc.prompt}</h1>
          <WordCloud entries={wcResults.entries} />
        </div>
      )}

      {state.phase === "reveal" && wall && wall.length > 0 && (
        <div className="mt-6">
          <h1 className="text-xl font-bold">{t("play.answers")}</h1>
          <AnswerWall answers={wall} />
        </div>
      )}

      {(state.phase === "results" || state.phase === "podium") && leaderboard && (
        <div className="mt-6">
          <h1 className="text-xl font-bold">{t("play.leaderboard")}</h1>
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

      {state.phase === "ended" && <p className="mt-6 text-lg">{t("play.thanks")}</p>}
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      <p className="mt-6 text-sm text-gray-500">
        <button type="button" onClick={() => router.push("/")} className="underline">
          Home
        </button>
      </p>
    </main>
  );
}

function WordCloud({ entries }: { entries: WordCloudEntry[] }) {
  const max = Math.max(1, ...entries.map((e) => e.count));
  return (
    <div className="mt-4 flex flex-wrap items-baseline gap-2">
      {entries.map((e) => (
        <span
          key={e.word.toLowerCase()}
          className="rounded border px-2 py-1"
          style={{ fontSize: `${0.9 + (e.count / max) * 1.1}rem` }}
        >
          {e.word}×{e.count}
        </span>
      ))}
    </div>
  );
}

function AnswerWall({ answers }: { answers: OpenTextAnswerView[] }) {
  return (
    <ul className="mt-3 flex flex-col gap-2">
      {answers.map((a) => (
        <li
          key={a.id}
          className={`rounded border p-3 ${a.highlighted ? "border-yellow-500 bg-yellow-50" : ""}`}
        >
          <p>{a.text}</p>
          <p className="mt-1 text-xs text-gray-500">— {a.displayName}</p>
        </li>
      ))}
    </ul>
  );
}

export default function PlayPageWrapper() {
  return (
    <Suspense fallback={<main className="p-8">Loading…</main>}>
      <PlayPage />
    </Suspense>
  );
}
