"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  t,
  tPlural,
  SOCKET_EVENTS,
  type HostHelloAck,
  type LeaderboardPayload,
  type LobbyUpdatePayload,
  type ResultsPayload,
  type SessionState,
  type SlideData,
  type SlideEventPayload,
} from "@slide-solution/shared";
import { getSlideComponents } from "@/components/slides";
import { disconnectSocket, getSocket } from "@/lib/socket";
import { trpc } from "@/lib/trpc";
import { useServerCountdown } from "@/lib/use-server-countdown";
import { useLocale } from "@slide-solution/ui";

// Host console: controls the session over the socket (intents only, ADR 0004).
// The per-slide panel (e.g. spinner wheel, open-text wall) is slide-type
// specific and lives in components/slides/<type>.tsx; per-slide host actions
// go through the generic host:action event dispatched by the slide handler.
export default function HostClient({ pin }: { pin: string }) {
  useLocale();
  const [state, setState] = useState<SessionState | null>(null);
  const [results, setResults] = useState<ResultsPayload | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload | null>(null);
  const [slideEvent, setSlideEvent] = useState<SlideEventPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [participantSearch, setParticipantSearch] = useState("");
  // Join URL is built from window.location.origin only after mount (never a
  // typeof window branch during render — that breaks hydration).
  const [joinUrl, setJoinUrl] = useState("");
  const utils = trpc.useUtils();

  useEffect(() => {
    if (state) setJoinUrl(`${window.location.origin}/play?pin=${state.pin}`);
  }, [state]);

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
      setError(e instanceof Error ? e.message : t("host.csv_error"));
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
    const onDiff = (d: { slideState?: Record<string, unknown> }) => {
      if (d.slideState) {
        setState((prev) =>
          prev ? { ...prev, slideState: { ...prev.slideState, ...d.slideState } } : prev,
        );
      }
    };
    socket.on(SOCKET_EVENTS.STATE, onState);
    socket.on(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
    socket.on(SOCKET_EVENTS.RESULTS, setResults);
    socket.on(SOCKET_EVENTS.LEADERBOARD, setLeaderboard);
    socket.on(SOCKET_EVENTS.SLIDE_EVENT, setSlideEvent);
    socket.on(SOCKET_EVENTS.STATE_DIFF, onDiff);
    return () => {
      socket.off(SOCKET_EVENTS.STATE, onState);
      socket.off(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
      socket.off(SOCKET_EVENTS.RESULTS, setResults);
      socket.off(SOCKET_EVENTS.LEADERBOARD, setLeaderboard);
      socket.off(SOCKET_EVENTS.SLIDE_EVENT, setSlideEvent);
      socket.off(SOCKET_EVENTS.STATE_DIFF, onDiff);
      disconnectSocket();
    };
  }, [pin]);

  // Per-slide transient UI state resets when the slide changes.
  const slideId = state?.slide?.id;
  useEffect(() => {
    setSlideEvent(null);
  }, [slideId]);

  const countdown = useServerCountdown(state);

  const intent = (event: string, payload?: unknown) => {
    setBusy(true);
    getSocket().emit(event, payload, (ack: { ok: boolean; reason?: string }) => {
      setBusy(false);
      if (!ack?.ok) setError(ack?.reason ?? "rejected");
    });
  };

  // Generic per-slide host action (spin, highlight, ...): dispatched server-side
  // to the current slide type's handler.
  const slideAction = (action: string, payload?: unknown) =>
    intent(SOCKET_EVENTS.HOST_ACTION, { action, payload });

  if (error && !state) {
    return (
      <main className="mx-auto max-w-lg p-8">
        <p className="text-red-400">{t("host.cannot_host", { pin, reason: error })}</p>
        <p className="mt-2">
          <Link href="/decks" className="underline">
            Back to my decks
          </Link>
        </p>
      </main>
    );
  }
  if (!state) {
    return <main className="p-8">{t("host.connecting")}</main>;
  }

  const slide = state.slide;
  const slideData = slide?.data as SlideData | undefined;
  const slideComponents = slide ? getSlideComponents(slide.type) : undefined;

  return (
    <main className="mx-auto max-w-2xl p-4 sm:p-8">
      <h1 className="text-2xl font-bold">{t("host.title", { pin: state.pin })}</h1>
      <p className="mt-1 text-sm text-gray-400">
        {tPlural("host.status_line", state.participants.length, { phase: state.phase, current: state.slideIndex === null ? "-" : state.slideIndex + 1, total: state.slidesCount })}
        {countdown !== null && (
          <span className="ml-2 font-mono">{t("host.time_left", { count: countdown })}</span>
        )}
      </p>
      {state.participants.length > 0 && (
        <div className="mt-2 rounded border p-3">
          <p className="text-sm font-semibold">
            {tPlural("host.participants", state.participants.length)}
          </p>
          <input
            value={participantSearch}
            onChange={(e) => setParticipantSearch(e.target.value)}
            placeholder={t("host.search_participants")}
            className="mt-2 w-full rounded border px-3 py-2 text-sm"
          />
          <ul className="mt-2 flex flex-col gap-1">
            {state.participants
              .filter((p) =>
                p.displayName.toLowerCase().includes(participantSearch.trim().toLowerCase()),
              )
              .map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded border px-3 py-1 text-sm"
                >
                  {/* Only connected, non-kicked players are listed: a kick or a
                      websocket disconnect removes the pseudo from this list
                      (the persisted session/leaderboard/CSV keep it). */}
                  <span className="truncate">{p.displayName}</span>
                  <button
                    type="button"
                    onClick={() => intent(SOCKET_EVENTS.HOST_KICK, { participantId: p.id })}
                    disabled={busy}
                    className="ml-2 shrink-0 rounded border border-red-500 px-2 py-1 text-red-400 disabled:opacity-50"
                  >
                    {t("host.kick")}
                  </button>
                </li>
              ))}
          </ul>
        </div>
      )}
      <p className="mt-1 text-sm">
        {t("host.join_url")} <span className="font-mono">{joinUrl}</span> —{" "}
        <Link href={`/s/${state.pin}`} className="underline" target="_blank">
          {t("host.open_projector")}
        </Link>{" "}
        —{" "}
        <button type="button" onClick={() => void exportCsv()} className="underline">
          {t("host.export_csv")}
        </button>
      </p>

      {slide && (
        <div className="mt-4 rounded border p-4">
          <p className="text-sm text-gray-400 capitalize">{t("host.slide_type", { type: slide.type })}</p>
          <p className="text-lg font-semibold">{slideData?.title || t("host.untitled")}</p>
          {slideComponents && (
            <slideComponents.host
              slide={slide}
              state={state}
              phase={state.phase}
              results={results}
              leaderboard={leaderboard}
              slideEvent={slideEvent}
              onAction={slideAction}
              busy={busy}
            />
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {state.phase === "lobby" && (
          <button onClick={() => intent(SOCKET_EVENTS.HOST_START)} disabled={busy} className="rounded bg-green-500 px-4 py-2 text-white disabled:opacity-50">
            {t("host.start")}
          </button>
        )}
        {(state.phase === "show" || state.phase === "locked") && (
          <>
            {/* Reveal must stay reachable in "locked" too: the engine auto-locks
                a quiz slide once every connected player has answered, and the
                state machine accepts reveal from show OR locked. */}
            {slide?.type === "quiz" && (
              <button onClick={() => intent(SOCKET_EVENTS.HOST_REVEAL)} disabled={busy} className="rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50">
                {t("host.reveal")}
              </button>
            )}
            <button onClick={() => intent(SOCKET_EVENTS.HOST_NEXT)} disabled={busy} className="rounded bg-gray-100 px-4 py-2 text-gray-900 disabled:opacity-50">
              {t("host.next")}
            </button>
          </>
        )}
        {state.phase === "reveal" && (
          <button onClick={() => intent(SOCKET_EVENTS.HOST_NEXT)} disabled={busy} className="rounded bg-gray-100 px-4 py-2 text-gray-900 disabled:opacity-50">
            {t("host.next")}
          </button>
        )}
        {state.phase === "leaderboard" && (
          <button onClick={() => intent(SOCKET_EVENTS.HOST_END)} disabled={busy} className="rounded bg-red-600 px-4 py-2 text-white disabled:opacity-50">
            {t("host.end_session")}
          </button>
        )}
        {state.phase !== "ended" && state.phase !== "leaderboard" && (
          <button onClick={() => intent(SOCKET_EVENTS.HOST_END)} disabled={busy} className="rounded border border-red-500 px-4 py-2 text-red-400 disabled:opacity-50">
            {t("host.end_now")}
          </button>
        )}
      </div>

      {state.phase === "ended" && <p className="mt-6 text-lg">{t("host.ended")}</p>}
      {error && <p className="mt-4 text-sm text-red-400">{error}</p>}
    </main>
  );
}
