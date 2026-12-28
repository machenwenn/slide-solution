"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  getReadingSlideDefinition,
  isQuizCategory,
  slideDisplayTitle,
  slideTypeName,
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
import { Button, Card, Input, useLocale } from "@slide-solution/ui";

// Host console: controls the session over the socket (intents only, ADR 0004).
// The per-slide panel (e.g. spinner wheel, open-text wall) is slide-type
// specific and lives in components/slides/<type>.tsx; per-slide host actions
// go through the generic host:action event dispatched by the slide handler.
export default function HostClient({ pin, sessionId }: { pin: string; sessionId: string }) {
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
      const data = await utils.sessions.exportCsv.fetch({ sessionId });
      const blob = new Blob([data.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `session-${data.sessionId}.csv`;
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
      <main className="mx-auto min-h-screen max-w-lg bg-canvas p-8 text-ink">
        <p role="alert" className="text-danger">{t("host.cannot_host", { pin, reason: error })}</p>
        {/* Error state keeps navigation escape hatches: back to
            the presentations list and to the profile — plain links, the
            session is untouched. */}
        <p className="mt-2 flex flex-wrap gap-4">
          <Link href="/presentations" className="text-primary underline underline-offset-2">
            {t("decks.back")}
          </Link>
          <Link href="/profile" className="text-primary underline underline-offset-2">
            {t("home.profile")}
          </Link>
        </p>
      </main>
    );
  }
  if (!state) {
    return <main className="min-h-screen bg-canvas p-8 text-ink">{t("host.connecting")}</main>;
  }

  const slide = state.slide;
  const slideData = slide?.data as SlideData | undefined;
  const slideComponents = slide ? getSlideComponents(slide.type) : undefined;
  // Reveal is offered on any slide type whose definition declares an answer
  // to reveal (revealsAnswer: quiz, truefalse, shortanswer, correctorder).
  const canReveal = slide ? (getReadingSlideDefinition(slide.type)?.revealsAnswer ?? false) : false;

  return (
    <main className="mx-auto min-h-screen max-w-2xl bg-canvas p-4 text-ink sm:p-8">
      <h1 className="text-2xl font-bold text-ink">{t("host.title", { pin: state.pin })}</h1>
      <p className="mt-2 text-sm text-ink-muted">
        {tPlural("host.status_line", state.participants.length, { phase: state.phase, current: state.slideIndex === null ? "-" : state.slideIndex + 1, total: state.slidesCount })}
        {countdown !== null && (
          <span className="ml-2 font-mono tabular-nums">{t("host.time_left", { count: countdown })}</span>
        )}
      </p>
      {state.participants.length > 0 && (
        <Card padding="sm" className="mt-2">
          <p className="text-sm font-semibold text-ink">
            {tPlural("host.participants", state.participants.length)}
          </p>
          <Input
            value={participantSearch}
            onChange={(e) => setParticipantSearch(e.target.value)}
            placeholder={t("host.search_participants")}
            aria-label={t("host.search_participants")}
            className="mt-2 w-full"
          />
          <ul className="mt-2 flex flex-col gap-2">
            {state.participants
              .filter((p) =>
                p.displayName.toLowerCase().includes(participantSearch.trim().toLowerCase()),
              )
              .map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded-control border border-line bg-surface px-3 py-1 text-sm text-ink"
                >
                  <span className="truncate text-ink">{p.displayName}</span>
                </li>
              ))}
          </ul>
        </Card>
      )}
      <p className="mt-1 text-sm text-ink-muted">
        {t("host.join_url")} <span className="font-mono text-ink">{joinUrl}</span> —{" "}
        <Link href={`/s/${state.pin}`} className="text-primary underline underline-offset-2" target="_blank">
          {t("host.open_projector")}
        </Link>{" "}
        —{" "}
        <button type="button" onClick={() => void exportCsv()} className="text-primary underline underline-offset-2">
          {t("host.export_csv")}
        </button>
      </p>

      {slide && (
        <Card className="mt-4">
          <p className="text-sm text-ink-muted">{slideTypeName(slide.type)}</p>
          <p className="text-lg font-semibold text-ink">{slideData ? slideDisplayTitle(slideData) : null}</p>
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
        </Card>
      )}

      <SpeakerNotesPanel sessionId={sessionId} slideId={slide?.id ?? null} ended={state.phase === "ended"} />

      <div className="mt-4 flex flex-wrap gap-3">
        {state.phase === "lobby" && (
          <Button onClick={() => intent(SOCKET_EVENTS.HOST_START)} disabled={busy}>
            {t("host.start")}
          </Button>
        )}
        {(state.phase === "locked" || (state.phase === "show" && !(slide && isQuizCategory(slide.type)))) && (
          <>
            {/* On a quiz-category slide in "show", wait for the full roster or
                the deadline (auto-lock) before offering reveal/next. Reveal is
                offered on any slide type whose definition sets revealsAnswer. */}
            {state.phase === "locked" && canReveal && (
              <Button variant="secondary" onClick={() => intent(SOCKET_EVENTS.HOST_REVEAL)} disabled={busy}>
                {t("host.reveal")}
              </Button>
            )}
            <Button variant="secondary" onClick={() => intent(SOCKET_EVENTS.HOST_NEXT)} disabled={busy}>
              {t("host.next")}
            </Button>
          </>
        )}
        {state.phase === "reveal" && (
          <Button variant="secondary" onClick={() => intent(SOCKET_EVENTS.HOST_NEXT)} disabled={busy}>
            {t("host.next")}
          </Button>
        )}
        {state.phase === "leaderboard" && (
          <Button variant="destructive" onClick={() => intent(SOCKET_EVENTS.HOST_END)} disabled={busy}>
            {t("host.end_session")}
          </Button>
        )}
        {state.phase !== "ended" && state.phase !== "leaderboard" && (
          <Button variant="ghost" className="text-danger hover:bg-danger/10 hover:text-danger" onClick={() => intent(SOCKET_EVENTS.HOST_END)} disabled={busy}>
            {t("host.end_now")}
          </Button>
        )}
      </div>

      {state.phase === "ended" && <p className="mt-8 text-lg text-ink">{t("host.ended")}</p>}
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
    </main>
  );
}

// Read-only private speaker note of the ACTIVE slide, fetched per
// (pin, slideId) pair. The query key carries the slideId, so a late response
// for a previous slide can never overwrite the current one, and the old text
// disappears immediately on slide change (the new key starts undefined).
// Hidden without an active slide, at session end, and when the note is empty.
// A read error stays local to this panel and never blocks the live controls.
function SpeakerNotesPanel({
  sessionId,
  slideId,
  ended,
}: {
  sessionId: string;
  slideId: string | null;
  ended: boolean;
}) {
  const noteQuery = trpc.sessions.getSpeakerNote.useQuery(
    { sessionId, slideId: slideId ?? "" },
    { enabled: slideId !== null && !ended, retry: false },
  );
  if (slideId === null || ended) return null;
  const note = noteQuery.data?.speakerNotes;
  // Hidden while loading and when the note is empty: only a real note (or a
  // local read error) renders the zone.
  if (!note && !noteQuery.isError) return null;
  return (
    <Card className="mt-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
        {t("host.speaker_notes")}
      </h2>
      {noteQuery.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {t("host.speaker_notes_error")}{" "}
          <button
            type="button"
            onClick={() => void noteQuery.refetch()}
            className="text-primary underline underline-offset-2"
          >
            {t("host.retry")}
          </button>
        </p>
      ) : note ? (
        <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-sm border border-line bg-surface px-3 py-2 text-sm text-ink">
          {note}
        </p>
      ) : null}
    </Card>
  );
}
