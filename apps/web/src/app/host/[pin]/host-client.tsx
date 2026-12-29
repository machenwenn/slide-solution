"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getReadingSlideDefinition,
  slideDisplayTitle,
  slideTypeName,
  t,
  tPlural,
  SOCKET_EVENTS,
  type HostCommandAck,
  type HostHelloAck,
  type LeaderboardPayload,
  type LobbyUpdatePayload,
  type ResultsPayload,
  type SessionState,
  type SlideData,
  type SlideEventPayload,
} from "@slide-solution/shared";
import { SlideTileVisual } from "@/components/editor/slide-tile-visual";
import type { DeckSlide } from "@/components/editor/editor-types";
import { getSlideComponents } from "@/components/slides";
import { disconnectSocket, getSocket } from "@/lib/socket";
import { trpc } from "@/lib/trpc";
import { useServerCountdown } from "@/lib/use-server-countdown";
import { Button, Card, Input, useLocale } from "@slide-solution/ui";

type NavigationTarget =
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "slide"; slideId: string };

function errorMessage(reason: string | undefined): string {
  if (reason === "stale_revision") return t("host.reason_stale_revision");
  if (reason === "invalid_transition") return t("host.reason_invalid_transition");
  if (reason === "read_only") return t("host.reason_read_only");
  if (reason === "wrong_slide") return t("host.reason_wrong_slide");
  return t("host.reason_rejected");
}

export default function HostClient({ pin, sessionId }: { pin: string; sessionId: string }) {
  useLocale();
  const [state, setState] = useState<SessionState | null>(null);
  const stateRef = useRef<SessionState | null>(null);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [realtimeReady, setRealtimeReady] = useState(false);
  const [participantSearch, setParticipantSearch] = useState("");
  const [joinUrl, setJoinUrl] = useState("");
  const [numberBuffer, setNumberBuffer] = useState("");
  const numberBufferRef = useRef("");
  const numberTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRailRef = useRef<HTMLButtonElement | null>(null);
  const utils = trpc.useUtils();
  const sessionQuery = trpc.sessions.getById.useQuery({ sessionId }, { retry: false });
  const railSlides = useMemo<DeckSlide[]>(
    () => (sessionQuery.data?.deck.slides ?? []).map((slide) => ({
      ...slide,
      speakerNotes: null,
      version: 0,
    })),
    [sessionQuery.data],
  );

  useEffect(() => {
    if (state) setJoinUrl(`${window.location.origin}/play?pin=${state.pin}`);
  }, [state]);

  useEffect(() => {
    const socket = getSocket();
    setRealtimeReady(false);
    const hello = () => {
      socket.emit(SOCKET_EVENTS.HOST_HELLO, { pin }, (ack: HostHelloAck) => {
        if (ack.ok) {
          stateRef.current = ack.state;
          setState(ack.state);
          setRealtimeReady(true);
          setError(null);
        } else {
          setRealtimeReady(false);
          setError(ack.reason);
        }
      });
    };
    const onConnect = () => {
      setRealtimeReady(false);
      hello();
    };
    const onDisconnect = () => setRealtimeReady(false);
    const onState = (next: SessionState) => {
      stateRef.current = next;
      setState(next);
    };
    const onLobby = (lobby: LobbyUpdatePayload) =>
      setState((prev) => prev ? { ...prev, participants: lobby.participants } : prev);
    const onResults = (results: ResultsPayload) => {
      setState((prev) => {
        if (
          !prev ||
          results.navigationRevision !== prev.navigationRevision ||
          results.slideId !== prev.slide?.id
        ) {
          return prev;
        }
        return {
          ...prev,
          results: { ...results, navigationRevision: results.navigationRevision },
        };
      });
    };
    const onLeaderboard = (payload: LeaderboardPayload) => {
      if (payload.navigationRevision === stateRef.current?.navigationRevision) {
        setLeaderboard(payload);
      }
    };
    const onSlideEvent = (event: SlideEventPayload) => {
      setState((prev) => {
        if (
          !prev ||
          event.navigationRevision !== prev.navigationRevision ||
          event.slideId !== prev.slide?.id
        ) {
          return prev;
        }
        return {
          ...prev,
          slideEvent: { ...event, navigationRevision: event.navigationRevision },
        };
      });
    };
    const onDiff = (diff: {
      slideState?: Record<string, unknown>;
      navigationRevision?: number;
      serverNow?: number;
    }) => {
      setState((prev) => {
        if (!prev || diff.navigationRevision !== prev.navigationRevision) return prev;
        return {
          ...prev,
          slideState: { ...prev.slideState, ...diff.slideState },
          serverNow: diff.serverNow ?? prev.serverNow,
        };
      });
    };
    socket.on(SOCKET_EVENTS.STATE, onState);
    socket.on(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
    socket.on(SOCKET_EVENTS.RESULTS, onResults);
    socket.on(SOCKET_EVENTS.LEADERBOARD, onLeaderboard);
    socket.on(SOCKET_EVENTS.SLIDE_EVENT, onSlideEvent);
    socket.on(SOCKET_EVENTS.STATE_DIFF, onDiff);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    if (socket.connected) onConnect();
    else hello();
    return () => {
      socket.off(SOCKET_EVENTS.STATE, onState);
      socket.off(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
      socket.off(SOCKET_EVENTS.RESULTS, onResults);
      socket.off(SOCKET_EVENTS.LEADERBOARD, onLeaderboard);
      socket.off(SOCKET_EVENTS.SLIDE_EVENT, onSlideEvent);
      socket.off(SOCKET_EVENTS.STATE_DIFF, onDiff);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      disconnectSocket();
    };
  }, [pin]);

  const intent = useCallback((event: string, payload: Record<string, unknown> = {}) => {
    const current = stateRef.current;
    if (!current || !realtimeReady || busy) return;
    const revision = current.navigationRevision;
    setBusy(true);
    setError(null);
    getSocket().emit(
      event,
      {
        ...payload,
        commandId: crypto.randomUUID(),
        navigationRevision: revision,
      },
      (ack: HostCommandAck) => {
        setBusy(false);
        if (!ack?.ok) {
          setError(errorMessage(ack?.reason));
          if (ack?.reason === "stale_revision") {
            getSocket().emit(SOCKET_EVENTS.HOST_HELLO, { pin }, (hello: HostHelloAck) => {
              if (hello.ok) {
                stateRef.current = hello.state;
                setState(hello.state);
              }
            });
          }
          return;
        }
        if (ack.duplicate || ack.navigationRevision !== revision) {
          getSocket().emit(SOCKET_EVENTS.HOST_HELLO, { pin }, (hello: HostHelloAck) => {
            if (hello.ok) {
              stateRef.current = hello.state;
              setState(hello.state);
            }
          });
        }
      },
    );
  }, [busy, pin, realtimeReady]);

  const navigate = useCallback((target: NavigationTarget) => {
    intent(SOCKET_EVENTS.HOST_NAVIGATE, { target });
  }, [intent]);

  const slideAction = useCallback((action: string, payload?: unknown) => {
    if (stateRef.current?.navigationMode !== "live") {
      setError(t("host.reason_read_only"));
      return;
    }
    intent(SOCKET_EVENTS.HOST_ACTION, { action, payload });
  }, [intent]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [role='dialog']")) return;
      if (target?.closest("button, summary, [role='button']") && (event.key === "Enter" || event.key === " ")) return;
      if (event.key === "Escape") {
        if (document.fullscreenElement) void document.exitFullscreen();
        else document.querySelectorAll("details[open]").forEach((panel) => panel.removeAttribute("open"));
        return;
      }
      if (!stateRef.current || !realtimeReady || busy) return;
      if (/^\d$/.test(event.key)) {
        event.preventDefault();
        const next = `${numberBufferRef.current}${event.key}`.slice(-3);
        numberBufferRef.current = next;
        setNumberBuffer(next);
        if (numberTimerRef.current) clearTimeout(numberTimerRef.current);
        numberTimerRef.current = setTimeout(() => {
          numberBufferRef.current = "";
          setNumberBuffer("");
        }, 1200);
        return;
      }
      if (event.key === "Enter" && numberBufferRef.current) {
        event.preventDefault();
        const position = Number(numberBufferRef.current);
        const slide = railSlides[position - 1];
        numberBufferRef.current = "";
        setNumberBuffer("");
        if (numberTimerRef.current) clearTimeout(numberTimerRef.current);
        if (!slide) {
          setError(t("host.invalid_slide_number"));
          return;
        }
        navigate({ kind: "slide", slideId: slide.id });
        return;
      }
      if (event.key === "ArrowRight" || event.key === "PageDown" || event.key === " ") {
        event.preventDefault();
        navigate({ kind: "next" });
      } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
        event.preventDefault();
        navigate({ kind: "previous" });
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (numberTimerRef.current) clearTimeout(numberTimerRef.current);
    };
  }, [busy, navigate, railSlides, realtimeReady]);

  const slideId = state?.slide?.id;
  useEffect(() => {
    activeRailRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [slideId]);

  const countdown = useServerCountdown(state);

  const exportCsv = async () => {
    setError(null);
    try {
      const data = await utils.sessions.exportCsv.fetch({ sessionId });
      const blob = new Blob([data.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `session-${data.sessionId}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("host.csv_error"));
    }
  };

  if (error && !state) {
    return (
      <main className="mx-auto min-h-screen max-w-lg bg-canvas p-8 text-ink">
        <p role="alert" className="text-danger">{t("host.cannot_host", { pin, reason: error })}</p>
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
  const canReveal = slide ? (getReadingSlideDefinition(slide.type)?.revealsAnswer ?? false) : false;
  const slideIndex = state.slideIndex;
  const nextSlide = slideIndex !== null ? railSlides[slideIndex + 1] : undefined;
  const deckId = sessionQuery.data?.deck.id;
  const returnHref = deckId
    ? `/presentations/${deckId}${slide ? `?slideId=${encodeURIComponent(slide.id)}` : ""}`
    : "/presentations";
  const controlsDisabled = busy || !realtimeReady || state.phase === "ended";
  const currentResults = state.results?.slideId === slide?.id ? state.results : null;
  const currentSlideEvent = state.slideEvent?.slideId === slide?.id ? state.slideEvent : null;

  const endSession = () => {
    if (window.confirm(t("host.confirm_end"))) intent(SOCKET_EVENTS.HOST_END);
  };

  const notesAndNext = (
    <>
      <SpeakerNotesPanel sessionId={sessionId} slideId={slide?.id ?? null} ended={state.phase === "ended"} />
      {nextSlide && (
        <Card className="mt-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
            {t("host.next_slide")}
          </h2>
          <div className="mt-2 aspect-video w-full overflow-hidden rounded-control border border-line bg-surface-muted">
            <SlideTileVisual slide={nextSlide} className="h-full w-full" />
          </div>
          <p className="mt-2 truncate text-sm font-medium text-ink">
            {nextSlide.position + 1}. {slideDisplayTitle(nextSlide.data)}
          </p>
        </Card>
      )}
    </>
  );

  return (
    <main className="mx-auto flex min-h-screen max-w-[1600px] flex-col bg-canvas p-4 text-ink sm:p-6">
      <header className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-bold text-ink">{t("host.title", { pin: state.pin })}</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {tPlural("host.status_line", state.participants.length, {
              phase: state.phase,
              current: slideIndex === null ? "-" : slideIndex + 1,
              total: state.slidesCount,
            })}
            {countdown !== null && (
              <span className="ml-2 font-mono tabular-nums">{t("host.time_left", { count: countdown })}</span>
            )}
          </p>
        </div>
        {state.navigationMode === "review" && (
          <span className="rounded-full bg-primary-soft px-3 py-1 text-sm font-semibold text-primary">
            {t("host.review_mode")}
          </span>
        )}
        {!realtimeReady && <span role="status" className="text-sm text-warning">{t("host.reconnecting")}</span>}
      </header>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-muted">
        <span>{t("host.join_url")} <span className="font-mono text-ink">{joinUrl}</span></span>
        <Link href={`/s/${state.pin}`} className="text-primary underline underline-offset-2" target="_blank">
          {t("host.open_projector")}
        </Link>
        <Link href={returnHref} className="text-primary underline underline-offset-2">
          {t("host.return_editor")}
        </Link>
        <button type="button" onClick={() => void exportCsv()} className="text-primary underline underline-offset-2">
          {t("host.export_csv")}
        </button>
      </div>

      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="min-w-0">
          <div className="relative aspect-video w-full overflow-auto rounded-card border border-line-strong bg-surface shadow-card">
            {slide && slideComponents ? (
              <slideComponents.host
                slide={slide}
                state={state}
                phase={state.phase}
                results={currentResults}
                leaderboard={leaderboard}
                slideEvent={currentSlideEvent}
                onAction={slideAction}
                busy={controlsDisabled || state.navigationMode === "review"}
              />
            ) : (
              <div className="flex h-full items-center justify-center p-8 text-center text-ink-muted">
                {state.phase === "lobby" ? t("host.lobby_waiting") : t("host.no_slide")}
              </div>
            )}
          </div>
          <p className="mt-2 truncate text-sm text-ink-muted">
            {slide ? `${slideTypeName(slide.type)} · ${slideData ? slideDisplayTitle(slideData) : ""}` : ""}
          </p>
        </section>
        <aside className="hidden min-w-0 lg:block">{notesAndNext}</aside>
      </div>

      <details className="mt-4 rounded-card border border-line bg-surface p-4 lg:hidden">
        <summary className="min-h-11 cursor-pointer font-semibold text-ink">{t("host.notes_and_next")}</summary>
        {notesAndNext}
      </details>

      <details className="mt-4 rounded-card border border-line bg-surface p-4">
        <summary className="min-h-11 cursor-pointer font-semibold text-ink">
          {tPlural("host.participants", state.participants.length)}
        </summary>
        {state.participants.length > 0 && (
          <div className="mt-2">
            <Input
              value={participantSearch}
              onChange={(event) => setParticipantSearch(event.target.value)}
              placeholder={t("host.search_participants")}
              aria-label={t("host.search_participants")}
              className="w-full"
            />
            <ul className="mt-2 flex max-h-40 flex-col gap-1 overflow-y-auto">
              {state.participants
                .filter((participant) => participant.displayName.toLowerCase().includes(participantSearch.trim().toLowerCase()))
                .map((participant) => (
                  <li key={participant.id} className="rounded-control border border-line bg-surface px-3 py-1 text-sm text-ink">
                    {participant.displayName}
                  </li>
                ))}
            </ul>
          </div>
        )}
      </details>

      <div className="mt-4 flex flex-wrap gap-2" aria-label={t("host.playback_controls")}>
        <Button
          variant="secondary"
          onClick={() => navigate({ kind: "previous" })}
          disabled={controlsDisabled || slideIndex === null || slideIndex <= 0 || state.phase === "leaderboard"}
        >
          {t("host.previous")}
        </Button>
        {state.phase === "lobby" && (
          <Button onClick={() => intent(SOCKET_EVENTS.HOST_START)} disabled={controlsDisabled}>
            {t("host.start")}
          </Button>
        )}
        {state.phase === "locked" && state.navigationMode === "live" && canReveal && (
          <Button variant="secondary" onClick={() => intent(SOCKET_EVENTS.HOST_REVEAL)} disabled={controlsDisabled}>
            {t("host.reveal")}
          </Button>
        )}
        {state.phase !== "lobby" && state.phase !== "ended" && state.phase !== "leaderboard" && (
          <Button onClick={() => navigate({ kind: "next" })} disabled={controlsDisabled}>
            {t("host.next")}
          </Button>
        )}
        {state.phase !== "ended" && (
          <Button variant="outline" className="!border-danger !text-danger" onClick={endSession} disabled={controlsDisabled}>
            {state.phase === "leaderboard" ? t("host.end_session") : t("host.end_now")}
          </Button>
        )}
      </div>

      <nav className="mt-4 rounded-card border border-line bg-surface p-3" aria-label={t("host.slide_rail")}>
        <div className="flex gap-3 overflow-x-auto pb-2">
          {railSlides.map((railSlide, index) => {
            const active = railSlide.id === slide?.id;
            return (
              <button
                key={railSlide.id}
                ref={active ? activeRailRef : undefined}
                type="button"
                data-host-slide={railSlide.id}
                aria-current={active ? "true" : undefined}
                aria-label={t("host.slide_item", {
                  position: index + 1,
                  title: `${slideTypeName(railSlide.type)} — ${slideDisplayTitle(railSlide.data)}`,
                })}
                onClick={() => navigate({ kind: "slide", slideId: railSlide.id })}
                disabled={controlsDisabled || state.phase === "lobby"}
                className={`w-28 shrink-0 rounded-control border p-1 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  active ? "border-primary bg-primary-soft" : "border-line-strong bg-surface hover:bg-surface-muted"
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                <span className="aspect-video block overflow-hidden rounded-control bg-surface-muted">
                  <SlideTileVisual slide={railSlide} className="h-full w-full" />
                </span>
                <span className="mt-1 block truncate px-1 text-xs font-semibold tabular-nums text-ink">
                  {index + 1} · {slideTypeName(railSlide.type)}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <p aria-live="polite" className="mt-2 min-h-6 text-sm text-ink-muted">
        {numberBuffer ? t("host.number_pending", { number: numberBuffer }) : ""}
      </p>
      {state.phase === "ended" && <p className="mt-2 text-lg text-ink">{t("host.ended")}</p>}
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    </main>
  );
}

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
  if (!note && !noteQuery.isError) return null;
  return (
    <Card>
      <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
        {t("host.speaker_notes")}
      </h2>
      {noteQuery.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {t("host.speaker_notes_error")}{" "}
          <button type="button" onClick={() => void noteQuery.refetch()} className="text-primary underline underline-offset-2">
            {t("host.retry")}
          </button>
        </p>
      ) : note ? (
        <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink">
          {note}
        </p>
      ) : null}
    </Card>
  );
}
