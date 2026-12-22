import { COUNTDOWN_DURATION_MS, type MusicForPhase } from "@slide-solution/shared";

export interface AudioSource {
  src: string;
  loop: boolean;
  preload: string;
  currentTime: number;
  readonly readyState: number;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: "src"): void;
  addEventListener(type: "ended" | "loadedmetadata", listener: () => void): void;
  removeEventListener(type: "ended" | "loadedmetadata", listener: () => void): void;
}

interface Playback {
  key: string;
  selection: MusicForPhase;
  source: AudioSource;
  getRemainingMs: (() => number | null) | null;
  onEnded: () => void;
  onLoadedMetadata: () => void;
  playPending: boolean;
  started: boolean;
  blocked: boolean;
  consumed: boolean;
}

interface PreloadedSource {
  url: string;
  source: AudioSource;
}

const DRIFT_TOLERANCE_SECONDS = 0.25;

function sameSelection(a: MusicForPhase, b: MusicForPhase): boolean {
  return a.url === b.url && a.loop === b.loop;
}

function releaseSource(source: AudioSource): void {
  source.pause();
  source.removeAttribute("src");
  source.load();
}

export class SessionAudioController {
  private current: Playback | null = null;
  private preloaded: PreloadedSource | null = null;
  private readonly playedOneShots = new Set<string>();

  constructor(
    private readonly createSource: (url: string) => AudioSource,
    private readonly onBlockedChange: (blocked: boolean) => void,
    private readonly preloadUrl: string | null = null,
  ) {
    this.ensurePreload();
  }

  update(
    key: string,
    selection: MusicForPhase | null,
    getRemainingMs: (() => number | null) | null = null,
  ): void {
    const current = this.current;
    if (selection && !selection.loop && this.playedOneShots.has(key) && current?.key !== key) {
      this.stop();
      this.ensurePreload();
      return;
    }
    if (current && current.key === key && selection && sameSelection(current.selection, selection)) {
      current.selection = selection;
      current.getRemainingMs = getRemainingMs;
      this.synchronize(current);
      return;
    }
    this.stop();
    if (!selection) {
      this.ensurePreload();
      return;
    }

    const preloaded = this.preloaded?.url === selection.url ? this.preloaded : null;
    const source = preloaded?.source ?? this.createSource(selection.url);
    if (preloaded) this.preloaded = null;
    source.loop = selection.loop;
    source.preload = "auto";
    const playback: Playback = {
      key,
      selection,
      source,
      getRemainingMs,
      onEnded: () => {},
      onLoadedMetadata: () => {},
      playPending: false,
      started: false,
      blocked: false,
      consumed: false,
    };
    playback.onEnded = () => {
      if (this.current !== playback) return;
      playback.consumed = true;
      this.setBlocked(playback, false);
    };
    playback.onLoadedMetadata = () => this.synchronize(playback);
    source.addEventListener("ended", playback.onEnded);
    source.addEventListener("loadedmetadata", playback.onLoadedMetadata);
    this.current = playback;
    this.synchronize(playback);
    if (this.current !== playback) return;
    void this.play(playback);
    this.ensurePreload();
  }

  retry(): void {
    const current = this.current;
    if (current?.blocked) void this.play(current);
  }

  destroy(): void {
    this.stop();
    if (this.preloaded) {
      releaseSource(this.preloaded.source);
      this.preloaded = null;
    }
  }

  private ensurePreload(): void {
    const url = this.preloadUrl;
    if (!url || this.preloaded?.url === url || this.current?.selection.url === url) return;
    if (this.preloaded) releaseSource(this.preloaded.source);
    const source = this.createSource(url);
    source.preload = "auto";
    source.load();
    this.preloaded = { url, source };
  }

  private stop(): void {
    const current = this.current;
    if (!current) return;
    this.current = null;
    current.consumed = true;
    current.source.removeEventListener("ended", current.onEnded);
    current.source.removeEventListener("loadedmetadata", current.onLoadedMetadata);
    releaseSource(current.source);
    if (current.blocked) {
      current.blocked = false;
      this.onBlockedChange(false);
    }
  }

  private setBlocked(playback: Playback, blocked: boolean): void {
    if (playback.blocked === blocked) return;
    playback.blocked = blocked;
    if (this.current === playback) this.onBlockedChange(blocked);
  }

  private freshOffset(playback: Playback): number | null | undefined {
    const selectedOffset = playback.selection.offsetSeconds;
    if (selectedOffset === undefined) return undefined;
    if (!playback.getRemainingMs) return selectedOffset;
    const remainingMs = playback.getRemainingMs();
    if (remainingMs === null || remainingMs <= 0) return null;
    return Math.max(0, (COUNTDOWN_DURATION_MS - remainingMs) / 1000);
  }

  private synchronize(playback: Playback): void {
    if (this.current !== playback || playback.consumed) return;
    const offset = this.freshOffset(playback);
    if (offset === null) {
      this.stop();
      this.ensurePreload();
      return;
    }
    if (offset === undefined || (!playback.started && playback.source.readyState < 1)) return;
    if (playback.started && Math.abs(playback.source.currentTime - offset) <= DRIFT_TOLERANCE_SECONDS) {
      return;
    }
    try {
      playback.source.currentTime = offset;
    } catch {
      return;
    }
  }

  private async play(playback: Playback): Promise<void> {
    if (
      this.current !== playback ||
      playback.playPending ||
      playback.started ||
      playback.consumed
    ) {
      return;
    }
    playback.playPending = true;
    try {
      await playback.source.play();
      playback.playPending = false;
      if (this.current !== playback) {
        playback.source.pause();
        return;
      }
      this.synchronize(playback);
      if (this.current !== playback) return;
      playback.started = true;
      if (!playback.selection.loop) this.playedOneShots.add(playback.key);
      this.setBlocked(playback, false);
    } catch {
      playback.playPending = false;
      if (this.current === playback && !playback.consumed) {
        this.setBlocked(playback, true);
      }
    }
  }
}
