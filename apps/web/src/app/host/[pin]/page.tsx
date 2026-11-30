"use client";

import Link from "next/link";
import { use, useEffect, useMemo, useState } from "react";
import {
  SOCKET_EVENTS,
  type HostHelloAck,
  type LobbyUpdatePayload,
  type ResultsPayload,
  buildWheelSegments,
  type SessionState,
  type SlideData,
  type SpinAck,
  type SpinResultPayload,
} from "@slide-solution/shared";
import { SpinnerWheel } from "@slide-solution/ui";
import { disconnectSocket, getSocket } from "@/lib/socket";
import { trpc } from "@/lib/trpc";
import { useServerCountdown } from "@/lib/use-server-countdown";

// Host console: controls the session over the socket (intents only, ADR 0004).
export default function HostPage({
  params,
}: {
  params: Promise<{ pin: string }>;
}) {
  const { pin } = use(params);
  const [state, setState] = useState<SessionState | null>(null);
  const [results, setResults] = useState<ResultsPayload | null>(null);
  const [spinResult, setSpinResult] = useState<SpinResultPayload | null>(null);
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const utils = trpc.useUtils();

  const exportCsv = async () => {
    setError(null);
    try {
      const data = await utils.sessions.exportCsv.fetch({ pin });
      const blob = new Blob([data.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `session-${data.pin}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "CSV export failed");
    }
  };

  useEffect(() => {
    const socket = getSocket();
    socket.emit(SOCKET_EVENTS.HOST_HELLO, { pin }, (ack: HostHelloAck) => {
      if (ack.ok) setState(ack.state);
      else setError(ack.reason);
    });
    const onState = (s: SessionState) => setState(s);
    const onLobby = (l: LobbyUpdatePayload) =>
      setState((prev) => (prev ? { ...prev, participants: l.participants } : prev));
    socket.on(SOCKET_EVENTS.STATE, onState);
    socket.on(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
    socket.on(SOCKET_EVENTS.RESULTS, setResults);
    socket.on(SOCKET_EVENTS.SPIN_RESULT, setSpinResult);
    const onDiff = (d: { spinnerExcludedIds?: string[] }) => {
      if (d.spinnerExcludedIds) setExcludedIds(d.spinnerExcludedIds);
    };
    socket.on(SOCKET_EVENTS.STATE_DIFF, onDiff);
    return () => {
      socket.off(SOCKET_EVENTS.STATE, onState);
      socket.off(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
      socket.off(SOCKET_EVENTS.RESULTS, setResults);
      socket.off(SOCKET_EVENTS.SPIN_RESULT, setSpinResult);
      socket.off(SOCKET_EVENTS.STATE_DIFF, onDiff);
      disconnectSocket();
    };
  }, [pin]);

  // Per-slide transient UI state resets when the slide changes.
  const slideId = state?.slide?.id;
  useEffect(() => {
    setSpinResult(null);
    setExcludedIds([]);
  }, [slideId]);

  const wheelSegments = useMemo(
    () => buildWheelSegments(state?.participants ?? []),
    [state?.participants],
  );
  const wheelTarget =
    spinResult && state?.slide && spinResult.slideId === state.slide.id
      ? wheelSegments.findIndex((seg) => seg.id === spinResult.winnerId)
      : null;

  const spin = () => {
    setBusy(true);
    setError(null);
    getSocket().emit(SOCKET_EVENTS.HOST_SPIN, (ack: SpinAck) => {
      setBusy(false);
      if (ack.ok) setSpinResult(ack.result);
      else setError(ack.reason);
    });
  };

  const countdown = useServerCountdown(state);

  const intent = (event: string, payload?: unknown) => {
    setBusy(true);
    getSocket().emit(event, payload, (ack: { ok: boolean; reason?: string }) => {
      setBusy(false);
      if (!ack?.ok) setError(ack?.reason ?? "rejected");
    });
  };

  if (error && !state) {
    return (
      <main className="mx-auto max-w-lg p-8">
        <p className="text-red-600">Cannot host session {pin}: {error}</p>
        <p className="mt-2">
          <Link href="/decks" className="underline">
            Back to my decks
          </Link>
        </p>
      </main>
    );
  }
  if (!state) {
    return <main className="p-8">Connecting as host…</main>;
  }

  const slide = state.slide;
  const slideData = slide?.data as SlideData | undefined;
  const joinUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/play?pin=${state.pin}`
      : `/play?pin=${state.pin}`;

  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="text-2xl font-bold">Host console — PIN {state.pin}</h1>
      <p className="mt-1 text-sm text-gray-600">
        Phase: <span className="font-mono">{state.phase}</span> — slide{" "}
        {state.slideIndex === null ? "-" : state.slideIndex + 1}/{state.slidesCount} —{" "}
        {state.participants.length} player(s)
        {countdown !== null && (
          <span className="ml-2 font-mono">— {countdown}s left</span>
        )}
      </p>
      {state.participants.length > 0 && (
        <p className="mt-1 text-sm text-gray-600">
          {state.participants.map((p) => p.displayName).join(", ")}
        </p>
      )}
      <p className="mt-1 text-sm">
        Join URL: <span className="font-mono">{joinUrl}</span> —{" "}
        <Link href={`/s/${state.pin}`} className="underline" target="_blank">
          Open projector
        </Link>{" "}
        —{" "}
        <button type="button" onClick={exportCsv} className="underline">
          Export CSV
        </button>
      </p>

      {slide && (
        <div className="mt-4 rounded border p-4">
          <p className="text-sm text-gray-500 capitalize">{slide.type} slide</p>
          <p className="text-lg font-semibold">{slideData?.title || "(untitled)"}</p>
          {slide.type === "quiz" && (
            <p className="mt-1">{(slideData as { question?: string })?.question}</p>
          )}
          {slide.type === "spinner" && (
            <div className="mt-3">
              {wheelSegments.length > 0 && (
                <div className="mb-3">
                  <SpinnerWheel
                    segments={wheelSegments}
                    targetIndex={wheelTarget === -1 ? null : wheelTarget}
                    spinKey={spinResult && spinResult.slideId === slide.id ? spinResult.spunAt : null}
                    size={200}
                    spinDurationMs={4500}
                  />
                </div>
              )}
              <button
                type="button"
                onClick={spin}
                disabled={busy}
                className="rounded bg-purple-700 px-4 py-2 text-white disabled:opacity-50"
              >
                Spin the wheel
              </button>
              {spinResult && spinResult.slideId === slide.id && (
                <p className="mt-2 text-lg font-semibold text-green-700">
                  Winner: {spinResult.winnerName}
                </p>
              )}
              <ul className="mt-3 flex flex-col gap-1">
                {state.participants.map((p) => {
                  const excluded = excludedIds.includes(p.id);
                  return (
                    <li key={p.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className={excluded ? "text-gray-400 line-through" : ""}>
                        {p.displayName}
                      </span>
                      <button
                        type="button"
                        disabled={excluded || busy}
                        onClick={() =>
                          intent(SOCKET_EVENTS.HOST_SPIN_REMOVE, { participantId: p.id })
                        }
                        className="rounded border px-2 py-0.5 text-xs disabled:opacity-50"
                      >
                        Exclude from future spins
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {state.phase === "lobby" && (
          <button onClick={() => intent(SOCKET_EVENTS.HOST_START)} disabled={busy} className="rounded bg-green-700 px-4 py-2 text-white disabled:opacity-50">
            Start
          </button>
        )}
        {(state.phase === "show" || state.phase === "locked") && (
          <>
            {state.phase === "show" && (
              <button onClick={() => intent(SOCKET_EVENTS.HOST_LOCK)} disabled={busy} className="rounded bg-gray-700 px-4 py-2 text-white disabled:opacity-50">
                Lock answers
              </button>
            )}
            <button onClick={() => intent(SOCKET_EVENTS.HOST_REVEAL)} disabled={busy} className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50">
              Reveal
            </button>
            <button onClick={() => intent(SOCKET_EVENTS.HOST_NEXT)} disabled={busy} className="rounded bg-gray-900 px-4 py-2 text-white disabled:opacity-50">
              Next
            </button>
          </>
        )}
        {(state.phase === "reveal" || state.phase === "results") && (
          <button onClick={() => intent(SOCKET_EVENTS.HOST_NEXT)} disabled={busy} className="rounded bg-gray-900 px-4 py-2 text-white disabled:opacity-50">
            Next
          </button>
        )}
        {state.phase === "podium" && (
          <button onClick={() => intent(SOCKET_EVENTS.HOST_END)} disabled={busy} className="rounded bg-red-700 px-4 py-2 text-white disabled:opacity-50">
            End session
          </button>
        )}
        {state.phase !== "ended" && state.phase !== "podium" && (
          <button onClick={() => intent(SOCKET_EVENTS.HOST_END)} disabled={busy} className="rounded border border-red-700 px-4 py-2 text-red-700 disabled:opacity-50">
            End now
          </button>
        )}
      </div>

      {results?.answers && results.answers.length > 0 && (
        <div className="mt-4 rounded border p-4">
          <p className="text-sm font-semibold">Answers ({results.answers.length}) — click to highlight</p>
          <ul className="mt-2 flex flex-col gap-1">
            {results.answers.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2 rounded border px-2 py-1 text-sm">
                <span>
                  {a.text} <span className="text-gray-500">— {a.displayName}</span>
                  {a.highlighted && <span className="ml-1 text-yellow-600">highlighted</span>}
                </span>
                <button
                  type="button"
                  onClick={() => intent(SOCKET_EVENTS.HOST_HIGHLIGHT, { answerId: a.id })}
                  className="rounded border px-2 py-0.5 text-xs"
                >
                  Highlight
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {state.phase === "ended" && <p className="mt-6 text-lg">Session ended.</p>}
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
    </main>
  );
}
