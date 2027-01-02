"use client";

import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";
import {
  t,
  tPlural,
  SOCKET_EVENTS,
  REACTION_EMOJI,
  REACTION_TYPES,
  emptyReactionCounts,
  type LeaderboardPayload,
  type LobbyUpdatePayload,
  type ReactionCounts,
  type ReactionPayload,
  type ReactionType,
  type ResultsPayload,
  type SessionState,
  type SlideEventPayload,
  type ViewerHelloAck,
  countdownFraction,
  isQuizCategory,
} from "@slide-solution/shared";
import { AnimatedContent, AnimatedList, CountUp, DotGrid } from "@/components/reactbits";
import { SessionMusic } from "@/components/session-music";

import { getSlideComponents, UnknownSlide } from "@/components/slides";
import { disconnectSocket, getSocket } from "@/lib/socket";
import { useServerCountdownReference } from "@/lib/use-server-countdown";
import { ReactionBurst, useLocale } from "@slide-solution/ui";

// Projector / big-screen view: read-only, joins the room as a viewer.
// Slide-type specific rendering lives in components/slides/<type>.tsx; this
// page only renders the session chrome (lobby, leaderboard, ended)
// and dispatches the current slide through the component registry.
export default function ProjectorClient({ pin }: { pin: string }) {
  useLocale();
  const [state, setState] = useState<SessionState | null>(null);
  const stateRef = useRef<SessionState | null>(null);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [realtimeReady, setRealtimeReady] = useState(false);
  // Live reactions: server-counted tallies + transient float animations.
  const [reactionCounts, setReactionCounts] = useState<ReactionCounts>(emptyReactionCounts());
  const [bursts, setBursts] = useState<{ id: number; type: ReactionType }[]>([]);
  const burstId = useRef(0);
  // Join URL for the QR code, built client-side from our own origin only.
  const [joinUrl, setJoinUrl] = useState("");

  useEffect(() => {
    setJoinUrl(`${window.location.origin}/play?pin=${pin}`);
  }, [pin]);

  useEffect(() => {
    const socket = getSocket();
    setRealtimeReady(false);
    const hello = () => {
      socket.emit(SOCKET_EVENTS.VIEWER_HELLO, { pin }, (ack: ViewerHelloAck) => {
        if (ack.ok) {
          stateRef.current = ack.state;
          setState(ack.state);
          setReactionCounts(ack.state.reactions);
          setRealtimeReady(true);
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
    const onState = (s: SessionState) => {
      stateRef.current = s;
      setState(s);
      setReactionCounts(s.reactions);
    };
    const onResults = (r: ResultsPayload) => {
      setState((prev) => {
        if (!prev || r.navigationRevision !== prev.navigationRevision || r.slideId !== prev.slide?.id) {
          return prev;
        }
        return { ...prev, results: { ...r, navigationRevision: r.navigationRevision } };
      });
    };
    const onLeaderboard = (l: LeaderboardPayload) => {
      if (l.navigationRevision === stateRef.current?.navigationRevision) setLeaderboard(l);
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
    const onReaction = (p: ReactionPayload) => {
      setReactionCounts(p.counts);
      burstId.current += 1;
      const id = burstId.current;
      setBursts((prev) => [...prev, { id, type: p.type }]);
    };
    const onLobby = (l: LobbyUpdatePayload) =>
      setState((prev) => (prev ? { ...prev, participants: l.participants } : prev));
    const onDiff = (d: {
      slideState?: Record<string, unknown>;
      navigationRevision?: number;
      serverNow?: number;
    }) => {
      setState((prev) => {
        if (!prev || d.navigationRevision !== prev.navigationRevision) return prev;
        return {
          ...prev,
          slideState: { ...prev.slideState, ...d.slideState },
          serverNow: d.serverNow ?? prev.serverNow,
        };
      });
    };
    socket.on(SOCKET_EVENTS.STATE, onState);
    socket.on(SOCKET_EVENTS.RESULTS, onResults);
    socket.on(SOCKET_EVENTS.LEADERBOARD, onLeaderboard);
    socket.on(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
    socket.on(SOCKET_EVENTS.SLIDE_EVENT, onSlideEvent);
    socket.on(SOCKET_EVENTS.STATE_DIFF, onDiff);
    socket.on(SOCKET_EVENTS.REACTION, onReaction);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    if (socket.connected) onConnect();
    return () => {
      socket.off(SOCKET_EVENTS.STATE, onState);
      socket.off(SOCKET_EVENTS.RESULTS, onResults);
      socket.off(SOCKET_EVENTS.LEADERBOARD, onLeaderboard);
      socket.off(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
      socket.off(SOCKET_EVENTS.SLIDE_EVENT, onSlideEvent);
      socket.off(SOCKET_EVENTS.STATE_DIFF, onDiff);
      socket.off(SOCKET_EVENTS.REACTION, onReaction);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      disconnectSocket();
    };
  }, [pin]);

  const countdownReference = useServerCountdownReference(state);
  const countdownMs = countdownReference.remainingMs;
  const countdown = countdownMs === null ? null : Math.max(0, Math.ceil(countdownMs / 1000));

  const removeBurst = (id: number) => {
    setBursts((prev) => prev.filter((b) => b.id !== id));
  };

  if (error) {
    return (
      <main className="flex h-dvh items-center justify-center bg-canvas p-8 text-ink">
        <p role="alert" className="text-xl text-danger">{t("s.not_found", { reason: error })}</p>
      </main>
    );
  }
  if (!state) {
    return (
      <main className="flex h-dvh items-center justify-center bg-canvas p-8 text-ink">
        <p className="text-xl text-ink">{t("s.connecting", { pin })}</p>
      </main>
    );
  }

  const slide = state.slide;
  const slideComponents = slide ? getSlideComponents(slide.type) : undefined;
  const musicOccurrenceKey = `${pin}:${state.navigationRevision}:${state.slideIndex ?? "none"}:${slide?.id ?? "none"}:${state.phase}:${state.navigationMode}`;

  // Home projection screen (lobby): left column takes 1/5 of the page and
  // shows the QR code with the join link below it; the rest shows the PIN
  // and the participants joining.
  if (state.phase === "lobby") {
    return (
      <main className="relative flex h-dvh w-full overflow-hidden bg-canvas text-ink">
        <SessionMusic
          phase={state.phase}
          slideType={state.slide?.type ?? null}
          occurrenceKey={musicOccurrenceKey}
          remainingMs={countdownMs}
          getRemainingMs={countdownReference.getRemainingMs}
          enabled={realtimeReady && state.navigationMode === "live"}
        />
        {/* Decorative circles, like the login page's side panel — purely visual. */}
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-primary/5" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-20 h-72 w-72 rounded-full bg-primary/5" />
        <aside className="relative flex w-1/5 min-w-48 flex-col items-center justify-center gap-4 border-r border-line bg-surface p-6">
          {joinUrl && (
            <>
              <div className="rounded-sm bg-white p-3">
                <QRCodeSVG value={joinUrl} size={180} level="M" />
              </div>
              <a
                href={joinUrl}
                className="break-all text-center text-sm text-primary underline underline-offset-2 hover:text-primary-hover"
              >
                {joinUrl}
              </a>
            </>
          )}
        </aside>
        <section className="relative flex flex-1 flex-col items-center justify-center overflow-hidden p-8 text-center">
          <DotGrid />
          <div className="relative z-10 flex w-full flex-col items-center">
            <AnimatedContent>
              <p className="text-2xl text-ink-muted">{t("s.join_at")}</p>
              <p className="mt-2 font-mono text-6xl font-bold tracking-widest tabular-nums text-ink sm:text-8xl">{state.pin}</p>
            </AnimatedContent>
            <p className="mt-6 text-xl text-ink">
              {tPlural("s.in_lobby", state.participants.length)}
            </p>
            <AnimatedList
              className="mt-4 flex max-h-[40vh] w-full max-w-md flex-col gap-2 overflow-y-auto"
              items={state.participants}
              getKey={(p) => p.id}
              animation="pop"
              stagger={0.04}
              renderItem={(p) => (
                <div className="rounded-sm border border-line bg-surface px-3 py-2 text-sm text-ink">
                  {p.displayName}
                </div>
              )}
            />
          </div>
        </section>
      </main>
    );
  }

  // After the lobby, the projection fills the screen (100dvh/100dvw, no
  // scrollbar — the center content scrolls internally when it overflows) and
  // the session chrome lives in fixed corner zones:
  // top-left answers + connected count, top-right compact timer, bottom-left
  // QR + domain + /play + PIN, bottom-right reactions with their totals. Join
  // stays possible in any live phase (rejected once ended).
  const joinText = joinUrl.replace(/^https?:\/\//, "").replace(/\?.*$/, "");
  const graphicLive = slide &&
    (state.phase === "show" || state.phase === "locked" || state.phase === "reveal") &&
    slide.type === "content" &&
    typeof slide.data === "object" && slide.data !== null &&
    "graphic" in slide.data && slide.data.graphic !== undefined;
  const liveSlide = slide
    ? slideComponents
      ? (
          <slideComponents.projector
            slide={slide}
            state={state}
            phase={state.phase}
            results={state.results?.slideId === slide.id ? state.results : null}
            leaderboard={leaderboard}
            slideEvent={state.slideEvent?.slideId === slide.id ? state.slideEvent : null}
          />
        )
      : <UnknownSlide slide={slide} />
    : null;
  return (
    <main
      data-testid="projector-main"
      className="relative flex h-dvh w-full flex-col overflow-hidden bg-canvas text-ink"
    >
      <SessionMusic
        phase={state.phase}
        slideType={state.slide?.type ?? null}
        occurrenceKey={musicOccurrenceKey}
        remainingMs={countdownMs}
        getRemainingMs={countdownReference.getRemainingMs}
        enabled={realtimeReady && state.navigationMode === "live"}
      />
      {/* Decorative circles, like the login page's side panel — purely visual. */}
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-primary/5" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-20 h-72 w-72 rounded-full bg-primary/5" />
      {/* Countdown bar: shrinks with the server-derived remaining time while
          the current slide has a timer (never a client-side clock). */}
      {countdownMs !== null && slide?.timerSeconds != null && (
        <div
          className="fixed left-0 top-0 z-20 h-2 w-full bg-surface-muted"
          role="progressbar"
          aria-label={t("s.timer_bar")}
          aria-valuemin={0}
          aria-valuemax={slide.timerSeconds}
          aria-valuenow={countdown ?? 0}
        >
          <div
            className="h-full bg-primary duration-200 ease-linear"
            style={{
              width: `${countdownFraction(countdownMs / 1000, slide.timerSeconds) * 100}%`,
              transitionProperty: "width",
            }}
          />
        </div>
      )}
      {state.phase !== "ended" && (
        <>
          {/* Top-left: answers given + participants currently connected. */}
          <div className="absolute left-4 top-4 z-10 flex flex-col items-start gap-2">
            {slide && isQuizCategory(slide.type) && (state.phase === "show" || state.phase === "locked") && (
              <div className="rounded-sm bg-surface/80 px-3 py-1 text-sm text-ink">
                {t("s.answered_count", {
                  answered: Number(state.slideState?.answeredCount ?? 0),
                })}
              </div>
            )}
            <div
              role="status"
              data-testid="connected-count"
              className="rounded-sm bg-surface/80 px-3 py-1 text-sm font-semibold text-ink"
            >
              {tPlural("s.connected", state.participants.length)}
            </div>
          </div>
          {/* Top-right: compact timer while the current slide has one. */}
          {countdown !== null && slide?.timerSeconds != null && (
            <div
              data-testid="projector-timer"
              className="absolute right-4 top-4 z-10 rounded-sm bg-surface/80 px-3 py-1 font-mono text-lg tabular-nums text-ink"
            >
              {countdown}s
            </div>
          )}
          {/* Bottom-left: QR (full join URL) + domain and /play path as plain
              text (no https://, no link styling) + the PIN, separated. */}
          {joinUrl && (
            <div className="absolute bottom-4 left-4 z-10 flex items-center gap-3 rounded-card border border-line bg-surface p-3">
              <div className="rounded-sm bg-white p-1" data-testid="projector-qr">
                <QRCodeSVG value={joinUrl} size={88} level="M" />
              </div>
              <div>
                <p className="text-sm text-ink-muted">{joinText}</p>
                <p
                  data-testid="projector-pin"
                  className="font-mono text-2xl font-bold tracking-widest tabular-nums text-ink"
                >
                  {state.pin}
                </p>
              </div>
            </div>
          )}
          {/* Bottom-right: reactions and their running totals. */}
          <div className="absolute bottom-4 right-4 z-10" data-testid="projector-reactions">
            <ReactionStrip counts={reactionCounts} bursts={bursts} onBurstDone={removeBurst} />
          </div>
        </>
      )}
      {graphicLive ? (
        <>
          <div
            key={`${state.phase}:${slide?.id ?? "none"}`}
            data-projector-graphic-layer
            className="absolute inset-0 overflow-hidden"
          >
            {liveSlide}
          </div>
          {state.phase === "locked" && (
            <p className="absolute bottom-24 left-1/2 z-10 -translate-x-1/2 rounded-sm bg-surface/80 px-3 py-1 text-xl text-ink-muted">
              {t("s.answers_closed")}
            </p>
          )}
        </>
      ) : (
        <AnimatedContent
          key={`${state.phase}:${slide?.id ?? "none"}`}
          className="flex flex-1 flex-col items-center justify-center overflow-y-auto p-4 pb-28 pt-20 text-center sm:p-8 sm:pb-28 sm:pt-20"
          distance={28}
          duration={0.45}
        >
          {(state.phase === "show" || state.phase === "locked" || state.phase === "reveal") &&
            slide && (
              <>
                {liveSlide}
                {state.phase === "locked" && (
                  <p className="mt-8 text-xl text-ink-muted">{t("s.answers_closed")}</p>
                )}
              </>
            )}

          {state.phase === "leaderboard" && leaderboard && (
            <>
              <h1 className="text-4xl font-bold text-ink">{t("s.leaderboard")}</h1>
              <AnimatedList
                className="mt-6 flex w-full max-w-xl flex-col gap-2"
                items={leaderboard.entries}
                getKey={(e) => e.participantId}
                animation="slide"
                stagger={0.06}
                renderItem={(e) => (
                  <div className="flex justify-between rounded-card border border-line bg-surface px-4 py-3 text-2xl text-ink">
                    <span>
                      {e.rank}. {e.displayName}
                    </span>
                    <span data-testid="leaderboard-score" className="font-mono">
                      <CountUp to={e.score} duration={1} />
                    </span>
                  </div>
                )}
              />
            </>
          )}

          {state.phase === "ended" && <p className="text-4xl font-bold text-ink">{t("s.thanks")}</p>}
        </AnimatedContent>
      )}
    </main>
  );
}

// Live reaction strip for the projector: one emoji per reaction type with its
// running total just below, and a floating burst animation above the emoji on
// every new reaction. Data-driven from REACTION_TYPES: adding/removing a
// reaction needs no change here. The count line always keeps its fixed height
// (blank while zero — nothing displayed at launch) so the emojis never shift.
function ReactionStrip({
  counts,
  bursts,
  onBurstDone,
}: {
  counts: ReactionCounts;
  bursts: { id: number; type: ReactionType }[];
  onBurstDone: (id: number) => void;
}) {
  return (
    <div className="flex items-end gap-3">
      {REACTION_TYPES.map((type) => (
        <div key={type} className="relative flex w-8 flex-col items-center">
          {bursts
            .filter((b) => b.type === type)
            .map((b) => (
              <ReactionBurst key={b.id} id={b.id} type={type} onDone={onBurstDone} />
            ))}
          <span className="text-xl" role="img" aria-label={t(`reactions.${type}`)}>
            {REACTION_EMOJI[type]}
          </span>
          {/* Fixed-height line: the total appears only above zero, but the
              reserved space keeps every emoji at a fixed position. */}
          <span className="h-4 font-mono text-xs leading-4 text-ink-muted">
            {counts[type] > 0 ? counts[type] : " "}
          </span>
        </div>
      ))}
    </div>
  );
}
