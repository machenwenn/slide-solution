"use client";

import { QRCodeSVG } from "qrcode.react";
import { use, useEffect, useState } from "react";
import {
  t,
  SOCKET_EVENTS,
  type LeaderboardPayload,
  type LobbyUpdatePayload,
  type PodiumPayload,
  type ResultsPayload,
  type SessionState,
  type SlideEventPayload,
  type ViewerHelloAck,
} from "@slide-solution/shared";
import { getSlideComponents, UnknownSlide } from "@/components/slides";
import { disconnectSocket, getSocket } from "@/lib/socket";
import { useServerCountdown } from "@/lib/use-server-countdown";
import { useLocale } from "@slide-solution/ui";

// Projector / big-screen view: read-only, joins the room as a viewer.
// Slide-type specific rendering lives in components/slides/<type>.tsx; this
// page only renders the session chrome (lobby, leaderboard, podium, ended)
// and dispatches the current slide through the component registry.
export default function ProjectorPage({
  params,
}: {
  params: Promise<{ pin: string }>;
}) {
  useLocale();
  const { pin } = use(params);
  const [state, setState] = useState<SessionState | null>(null);
  const [results, setResults] = useState<ResultsPayload | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload | null>(null);
  const [podium, setPodium] = useState<PodiumPayload | null>(null);
  const [slideEvent, setSlideEvent] = useState<SlideEventPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Join URL for the QR code, built client-side from our own origin only.
  const [joinUrl, setJoinUrl] = useState("");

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
    const onDiff = (d: { slideState?: Record<string, unknown> }) => {
      if (d.slideState) {
        setState((prev) =>
          prev ? { ...prev, slideState: { ...prev.slideState, ...d.slideState } } : prev,
        );
      }
    };
    socket.on(SOCKET_EVENTS.STATE, onState);
    socket.on(SOCKET_EVENTS.RESULTS, setResults);
    socket.on(SOCKET_EVENTS.LEADERBOARD, setLeaderboard);
    socket.on(SOCKET_EVENTS.PODIUM, setPodium);
    socket.on(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
    socket.on(SOCKET_EVENTS.SLIDE_EVENT, setSlideEvent);
    socket.on(SOCKET_EVENTS.STATE_DIFF, onDiff);
    return () => {
      socket.off(SOCKET_EVENTS.STATE, onState);
      socket.off(SOCKET_EVENTS.RESULTS, setResults);
      socket.off(SOCKET_EVENTS.LEADERBOARD, setLeaderboard);
      socket.off(SOCKET_EVENTS.PODIUM, setPodium);
      socket.off(SOCKET_EVENTS.LOBBY_UPDATE, onLobby);
      socket.off(SOCKET_EVENTS.SLIDE_EVENT, setSlideEvent);
      socket.off(SOCKET_EVENTS.STATE_DIFF, onDiff);
      disconnectSocket();
    };
  }, [pin]);

  const countdown = useServerCountdown(state);

  // Slide-type events reset when the slide on screen changes.
  const slideId = state?.slide?.id;
  useEffect(() => {
    setSlideEvent(null);
  }, [slideId]);

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center p-8">
        <p className="text-xl text-red-400">{t("s.not_found", { reason: error })}</p>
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
  const slideComponents = slide ? getSlideComponents(slide.type) : undefined;

  // Home projection screen (lobby): left column takes 1/5 of the page and
  // shows the QR code with the join link below it; the rest shows the PIN
  // and the participants joining.
  if (state.phase === "lobby") {
    return (
      <main className="flex min-h-screen w-full">
        <aside className="flex w-1/5 min-w-48 flex-col items-center justify-center gap-4 border-r border-gray-800 bg-gray-900 p-6">
          {joinUrl && (
            <>
              <div className="rounded-xl bg-white p-3">
                <QRCodeSVG value={joinUrl} size={180} level="M" />
              </div>
              <a
                href={joinUrl}
                className="break-all text-center text-sm text-indigo-400 underline underline-offset-2 hover:text-indigo-300"
              >
                {joinUrl}
              </a>
            </>
          )}
        </aside>
        <section className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <p className="text-2xl text-gray-400">{t("s.join_at")}</p>
          <p className="mt-2 text-6xl font-mono font-bold tracking-widest sm:text-8xl">{state.pin}</p>
          <p className="mt-6 text-xl">
            {t("s.in_lobby", { count: state.participants.length })}
          </p>
          <ul className="mt-2 flex flex-wrap justify-center gap-2">
            {state.participants.map((p) => (
              <li key={p.id} className="rounded border border-gray-700 px-2 py-1 text-sm">
                {p.displayName}
              </li>
            ))}
          </ul>
        </section>
      </main>
    );
  }

  // After the lobby, a top banner stays visible for the whole live session
  // (join is accepted in any live phase, rejected once ended) so late
  // participants can still join from the QR code or the link.
  return (
    <main className="flex min-h-screen flex-col">
      {state.phase !== "ended" && joinUrl && (
        <header className="flex items-center justify-center gap-4 border-b border-gray-800 bg-gray-900 px-4 py-2">
          <div className="rounded bg-white p-1">
            <QRCodeSVG value={joinUrl} size={56} level="M" />
          </div>
          <a
            href={joinUrl}
            className="break-all text-sm text-indigo-400 underline underline-offset-2 hover:text-indigo-300"
          >
            {joinUrl}
          </a>
        </header>
      )}
      <div className="flex flex-1 flex-col items-center justify-center p-4 text-center sm:p-8">
      {(state.phase === "show" || state.phase === "locked" || state.phase === "reveal") &&
        slide && (
          <>
            {(state.phase === "show" || state.phase === "locked") && countdown !== null && (
              <p className="mt-4 text-3xl font-mono">{countdown}s</p>
            )}
            {slideComponents ? (
              <slideComponents.projector
                slide={slide}
                state={state}
                phase={state.phase}
                results={results}
                slideEvent={slideEvent}
              />
            ) : (
              <UnknownSlide slide={slide} />
            )}
            {state.phase === "locked" && (
              <p className="mt-8 text-xl text-gray-400">{t("s.answers_closed")}</p>
            )}
          </>
        )}

      {state.phase === "results" && leaderboard && (
        <>
          <h1 className="text-4xl font-bold">{t("s.leaderboard")}</h1>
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
          <h1 className="text-4xl font-bold">{t("s.podium")}</h1>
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

      {state.phase === "ended" && <p className="text-4xl font-bold">{t("s.thanks")}</p>}
      </div>
    </main>
  );
}
