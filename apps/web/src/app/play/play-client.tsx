"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  t,
  tPlural,
  SOCKET_EVENTS,
  REACTION_EMOJI,
  REACTION_TYPES,
  type JoinAck,
  type LeaderboardPayload,
  type LobbyUpdatePayload,
  type PlayerSnapshot,
  type ReactAck,
  type ReactionType,
  type ResultsPayload,
  type SessionState,
  type SlideEventPayload,
  isValidPin,
  pinFromSearchParam,
} from "@slide-solution/shared";
import { getSlideComponents, UnknownSlide } from "@/components/slides";
import { disconnectSocket, getSocket, rejoinTokenKey } from "@/lib/socket";
import { clearRejoinTokenIfCurrent, storeRotatedRejoinToken } from "@/lib/rejoin-token";
import { useServerCountdown } from "@/lib/use-server-countdown";
import { Button, Input, useLocale } from "@slide-solution/ui";

// Player screen: join by PIN, then render the current slide through the
// slide-type component registry (components/slides/<type>.tsx). Only the
// session chrome (join form, status line, lobby, leaderboard, ended) lives
// here.
function PlayPage() {
  const params = useSearchParams();
  // Prefill the PIN field only when ?pin= is exactly 6 ASCII digits (leading
  // zero kept); anything else leaves the field empty — no 404, no redirect.
  const [pin, setPin] = useState(() => pinFromSearchParam(params.get("pin")));
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<PlayerSnapshot | null>(null);
  const stateRef = useRef<PlayerSnapshot | null>(null);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload | null>(null);
  const [answered, setAnswered] = useState(false);

  useEffect(() => {
    const socket = getSocket();
    const onState = (s: SessionState) => {
      const snapshot = s as PlayerSnapshot;
      stateRef.current = snapshot;
      setState(snapshot);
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
    socket.on(SOCKET_EVENTS.STATE, onState);
    socket.on(SOCKET_EVENTS.RESULTS, onResults);
    socket.on(SOCKET_EVENTS.LEADERBOARD, onLeaderboard);
    socket.on(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
    socket.on(SOCKET_EVENTS.SLIDE_EVENT, onSlideEvent);
    socket.on(SOCKET_EVENTS.STATE_DIFF, onDiff);
    // Reconnect recovery via the session ID: whenever this device holds a
    // reconnectToken for this PIN (socket drop, browser closed, page refresh),
    // rejoin automatically — the user never re-enters their pseudo; the server
    // restores the same participant (pseudo, score, answers) into the session.
    let disposed = false;
    const rejoin = (targetPin: string, token: string, retry = 0): void => {
      socket.emit(SOCKET_EVENTS.PLAYER_REJOIN, { pin: targetPin, reconnectToken: token }, (ack: JoinAck) => {
        if (disposed) return;
        const key = rejoinTokenKey(targetPin);
        if (ack.ok) {
          storeRotatedRejoinToken(localStorage, key, token, ack.reconnectToken);
          stateRef.current = ack.state;
          setState(ack.state);
          return;
        }
        const current = localStorage.getItem(key);
        if (current && current !== token && retry < 3) {
          rejoin(targetPin, current, retry + 1);
          return;
        }
        clearRejoinTokenIfCurrent(localStorage, key, token);
        setState(null);
      });
    };
    const onConnect = () => {
      if (!pin) return;
      const token = localStorage.getItem(rejoinTokenKey(pin));
      if (token) rejoin(pin, token);
    };
    socket.on("connect", onConnect);
    if (socket.connected) onConnect();
    return () => {
      disposed = true;
      socket.off(SOCKET_EVENTS.STATE, onState);
      socket.off(SOCKET_EVENTS.RESULTS, onResults);
      socket.off(SOCKET_EVENTS.LEADERBOARD, onLeaderboard);
      socket.off(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
      socket.off(SOCKET_EVENTS.SLIDE_EVENT, onSlideEvent);
      socket.off(SOCKET_EVENTS.STATE_DIFF, onDiff);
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
  }, [slideId]);

  // Fresh join happens ONLY on button click. If this device already holds a
  // session ID for this PIN, the click rejoins that identity (score, answers)
  // instead of creating a duplicate participant with the same pseudo — the
  // session ID is the identity rule, the pseudo is not.
  const join = () => {
    setError(null);
    const socket = getSocket();
    const p = pin.trim();
    const handleJoinAck = (ack: JoinAck) => {
      if (ack.ok) {
        localStorage.setItem(rejoinTokenKey(ack.state.pin), ack.reconnectToken);
        stateRef.current = ack.state;
          setState(ack.state);
      } else if (ack.reason === "session_full") {
        setError(t("play.session_full"));
      } else if (ack.reason === "session_not_found" || ack.reason === "session_ended") {
        // Uniform message: unknown and ended sessions are indistinguishable.
        setError(t("play.session_not_found"));
      } else {
        setError(ack.reason);
      }
    };
    // If this device already joined this PIN, recover that identity (score,
    // answers) instead of creating a duplicate participant.
    const token = localStorage.getItem(rejoinTokenKey(p));
    if (token) {
      socket.emit(SOCKET_EVENTS.PLAYER_REJOIN, { pin: p, reconnectToken: token }, (ack: JoinAck) => {
        const key = rejoinTokenKey(p);
        if (ack.ok) {
          storeRotatedRejoinToken(localStorage, key, token, ack.reconnectToken);
          stateRef.current = ack.state;
          setState(ack.state);
        } else {
          clearRejoinTokenIfCurrent(localStorage, key, token);
          handleJoinAck(ack);
        }
      });
    } else {
      socket.emit(
        SOCKET_EVENTS.PLAYER_JOIN,
        { pin: p, displayName: displayName.trim() },
        handleJoinAck,
      );
    }
  };

  const answer = (payload: unknown) => {
    // Never emit outside the "show" phase (server validates too, but the
    // client must refuse immediately: locked/reveal forms are not interactive).
    if (state?.phase !== "show" || state.navigationMode !== "live" || !state.slide) return;
    const socket = getSocket();
    socket.emit(
      SOCKET_EVENTS.PLAYER_ANSWER,
      {
        slideId: state.slide.id,
        navigationRevision: state.navigationRevision,
        payload,
      },
      (ack: { ok: boolean; reason?: string }) => {
        if (ack.ok) setAnswered(true);
        else setError(ack.reason ?? "error");
      },
    );
  };

  // Live reaction: fire-and-forget intent; the server counts and broadcasts.
  const react = (type: ReactionType) => {
    getSocket().emit(SOCKET_EVENTS.PLAYER_REACT, { type }, (ack: ReactAck) => {
      if (!ack.ok && ack.reason !== "rate_limited") setError(ack.reason);
    });
  };

  if (!state) {
    return (
      <main className="mx-auto min-h-screen max-w-sm bg-canvas p-4 text-ink sm:p-8">
        <h1 className="text-2xl font-bold text-ink">{t("play.join_title")}</h1>
        <div className="mt-4 flex flex-col gap-2">
          <Input
            value={pin}
            onChange={(e) => {
              // Manual entry: digits only, 6 max — an invalid format can never be submitted.
              setPin(e.target.value.replace(/\D/g, "").slice(0, 6));
              setError(null);
            }}
            placeholder={t("play.pin_placeholder")}
            inputMode="numeric"
            maxLength={6}
            aria-label={t("play.pin_placeholder")}
          />
          <Input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={t("play.name_placeholder")}
            maxLength={30}
            aria-label={t("play.name_placeholder")}
          />
          <Button
            type="button"
            onClick={join}
            disabled={!isValidPin(pin.trim()) || !displayName.trim()}
            size="lg"
            className="w-full min-h-14"
          >
            {t("play.join")}
          </Button>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        </div>
      </main>
    );
  }

  const slide = state.slide;
  const slideComponents = slide ? getSlideComponents(slide.type) : undefined;
  // Only the results of the CURRENT slide may be displayed: a stale RESULTS
  // event (previous slide, same type) must never render between two questions.
  const activeResults = state.results?.slideId === slide?.id ? state.results : null;
  const activeSlideEvent = state.slideEvent?.slideId === slide?.id ? state.slideEvent : null;
  const answeredNow = answered || (state.self?.answeredSlideId != null && state.self.answeredSlideId === slide?.id);

  return (
    <main className="mx-auto min-h-screen max-w-lg bg-canvas p-4 pb-32 text-ink sm:p-8">
      <p className="text-sm text-ink-muted">
        {tPlural("play.status_line", state.participants.length, { pin: state.pin, phase: state.phase })}
        {state.self?.displayName && ` ${t("play.you", { name: state.self.displayName })}`}
        {countdown !== null && ` ${t("play.time_left", { count: countdown })}`}
        {typeof state.self?.score === "number" && ` ${t("play.your_score", { score: state.self.score })}`}
      </p>

      {state.phase === "lobby" && (
        <p className="mt-6 text-lg text-ink">{t("play.waiting")}</p>
      )}

      {(state.phase === "show" || state.phase === "reveal" ||
        (state.navigationMode === "review" && state.phase === "locked")) && slide && (
        slideComponents ? (
          <slideComponents.player
            key={slide.id}
            slide={slide}
            state={state}
            phase={state.phase}
            results={activeResults}
            leaderboard={leaderboard}
            slideEvent={activeSlideEvent}
            onAnswer={answer}
            answered={answeredNow}
          />
        ) : (
          <UnknownSlide slide={slide} />
        )
      )}

      {state.phase === "locked" && state.navigationMode === "live" && (
        <p className="mt-6 text-lg text-ink">{t("play.locked")}</p>
      )}

      {state.phase === "leaderboard" && leaderboard && (
        <div className="mt-6">
          <h1 className="text-xl font-bold text-ink">{t("play.leaderboard")}</h1>
          <ol className="mt-2 flex flex-col gap-1">
            {leaderboard.entries.map((e) => (
              <li key={e.participantId} className="flex justify-between rounded-control border border-line bg-surface px-3 py-2">
                <span>
                  {e.rank}. {e.displayName}
                </span>
                <span className="font-mono tabular-nums text-ink">{e.score}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {state.phase === "ended" && <p className="mt-6 text-lg text-ink">{t("play.thanks")}</p>}
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}

      {/* Live reactions: one button per reaction type, data-driven from
          REACTION_TYPES so adding/removing a reaction never touches this UI.
          Hidden during the lobby: reactions are a live-session feature. */}
      {state.phase !== "lobby" && (
      <div className="fixed bottom-0 left-0 right-0 border-t border-line bg-surface/95 px-4 py-2 shadow-raised backdrop-blur">
        <div className="mx-auto flex max-w-lg items-center justify-center gap-3">
          {REACTION_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              aria-label={t(`reactions.${type}`)}
              onClick={() => react(type)}
              className="flex h-12 w-12 items-center justify-center rounded-full border border-line-strong bg-surface-muted text-2xl transition duration-fast hover:bg-primary-soft active:scale-90"
            >
              {REACTION_EMOJI[type]}
            </button>
          ))}
        </div>
      </div>
      )}
    </main>
  );
}

export default function PlayPageWrapper() {
  useLocale();
  return (
    <Suspense fallback={<main className="min-h-screen bg-canvas p-8 text-ink">{t("app.loading")}</main>}>
      <PlayPage />
    </Suspense>
  );
}
