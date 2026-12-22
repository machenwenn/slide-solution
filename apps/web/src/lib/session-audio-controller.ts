import type { MusicForPhase } from "@slide-solution/shared";

export interface AudioSource {
  loop: boolean;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: "ended", listener: () => void): void;
  removeEventListener(type: "ended", listener: () => void): void;
}

interface Playback {
  key: string;
  selection: MusicForPhase;
  source: AudioSource;
  onEnded: () => void;
  playPending: boolean;
  started: boolean;
  blocked: boolean;
  consumed: boolean;
}

function sameSelection(a: MusicForPhase, b: MusicForPhase): boolean {
  return a.url === b.url && a.loop === b.loop;
}

export class SessionAudioController {
  private current: Playback | null = null;

  constructor(
    private readonly createSource: (url: string) => AudioSource,
    private readonly onBlockedChange: (blocked: boolean) => void,
  ) {}

  update(key: string, selection: MusicForPhase | null): void {
    const current = this.current;
    if (current && current.key === key && selection && sameSelection(current.selection, selection)) {
      return;
    }
    this.stop();
    if (!selection) return;

    const source = this.createSource(selection.url);
    source.loop = selection.loop;
    const playback: Playback = {
      key,
      selection,
      source,
      onEnded: () => {},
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
    source.addEventListener("ended", playback.onEnded);
    this.current = playback;
    void this.play(playback);
  }

  retry(): void {
    const current = this.current;
    if (current?.blocked) void this.play(current);
  }

  destroy(): void {
    this.stop();
  }

  private stop(): void {
    const current = this.current;
    if (!current) return;
    this.current = null;
    current.consumed = true;
    current.source.removeEventListener("ended", current.onEnded);
    current.source.pause();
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
      playback.started = true;
      this.setBlocked(playback, false);
    } catch {
      playback.playPending = false;
      if (this.current === playback && !playback.consumed) {
        this.setBlocked(playback, true);
      }
    }
  }
}
