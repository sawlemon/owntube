/**
 * The arithmetic of one play session, kept free of the DOM so it can be tested:
 * the recorder (components/player/play-session-recorder.tsx) feeds it player
 * events and a once-a-second tick, and sends `snapshot()` to the server.
 */

/** Fraction of the length that counts as watched through (as in watch-event.ts). */
export const SESSION_COMPLETION_RATIO = 0.97;

/** A position jump bigger than this beyond normal playback is a seek, not play. */
const SEEK_SLACK_SECONDS = 1.5;

export type TickState = {
  /** Seconds since the previous tick (wall clock). */
  dt: number;
  playing: boolean;
  visible: boolean;
  muted: boolean;
  captions: boolean;
  fullscreen: boolean;
  pip: boolean;
  mini: boolean;
};

export type MeterSnapshot = {
  startPositionSeconds?: number;
  endPositionSeconds?: number;
  maxPositionSeconds?: number;
  watchedSeconds: number;
  playWallSeconds: number;
  visiblePlaySeconds: number;
  backgroundPlaySeconds: number;
  pausedSeconds: number;
  coverageRatio?: number;
  segments: Array<[number, number]>;
  completed: boolean;
  reachedEnd: boolean;
  seekCount: number;
  seekForwardSeconds: number;
  seekBackSeconds: number;
  pauseCount: number;
  bufferCount: number;
  bufferSeconds: number;
  rateChangeCount: number;
  maxPlaybackRate: number;
  mutedSeconds: number;
  volume?: number;
  captionsSeconds: number;
  fullscreenSeconds: number;
  pipSeconds: number;
  miniPlayerSeconds: number;
  maxVideoHeight?: number;
};

const round = (n: number) => Math.round(n * 100) / 100;

/** Adds [a, b] to sorted, non-overlapping ranges, merging touching ones. */
export function addRange(
  ranges: Array<[number, number]>,
  a: number,
  b: number,
): Array<[number, number]> {
  if (!(b > a)) return ranges;
  const out: Array<[number, number]> = [];
  let start = a;
  let end = b;
  let placed = false;
  for (const [s, e] of ranges) {
    if (e < start - 0.5) out.push([s, e]);
    else if (s > end + 0.5) {
      if (!placed) {
        out.push([start, end]);
        placed = true;
      }
      out.push([s, e]);
    } else {
      start = Math.min(start, s);
      end = Math.max(end, e);
    }
  }
  if (!placed) out.push([start, end]);
  return out;
}

export class PlaySessionMeter {
  private started = false;
  private lastPosition: number | null = null;
  private startPosition?: number;
  private maxPosition?: number;
  private ranges: Array<[number, number]> = [];
  private bufferingSince: number | null = null;
  private s: Omit<
    MeterSnapshot,
    | "segments"
    | "coverageRatio"
    | "startPositionSeconds"
    | "endPositionSeconds"
    | "maxPositionSeconds"
  > = {
    watchedSeconds: 0,
    playWallSeconds: 0,
    visiblePlaySeconds: 0,
    backgroundPlaySeconds: 0,
    pausedSeconds: 0,
    completed: false,
    reachedEnd: false,
    seekCount: 0,
    seekForwardSeconds: 0,
    seekBackSeconds: 0,
    pauseCount: 0,
    bufferCount: 0,
    bufferSeconds: 0,
    rateChangeCount: 0,
    maxPlaybackRate: 1,
    mutedSeconds: 0,
    captionsSeconds: 0,
    fullscreenSeconds: 0,
    pipSeconds: 0,
    miniPlayerSeconds: 0,
  };

  constructor(private durationSeconds: number) {}

  get hasStarted(): boolean {
    return this.started;
  }

  /**
   * Watched through: `ended` fired or the head passed 97%. Some players stop a
   * hair before the end without `ended`, so both count.
   */
  get isFinished(): boolean {
    return this.s.reachedEnd || this.s.completed;
  }

  get reachedEnd(): boolean {
    return this.s.reachedEnd;
  }

  setDuration(seconds: number): void {
    if (Number.isFinite(seconds) && seconds > 0) this.durationSeconds = seconds;
  }

  /** The first frame played: the session begins here. */
  start(position: number): void {
    if (this.started) return;
    this.started = true;
    this.startPosition = position;
    this.lastPosition = position;
    this.maxPosition = position;
  }

  /** A playback position report (timeupdate) at the given speed. */
  position(position: number, rate: number, wallSinceLast: number): void {
    if (!this.started || !Number.isFinite(position)) return;
    const last = this.lastPosition ?? position;
    const delta = position - last;
    const allowed =
      Math.max(1, rate) * Math.max(0.25, wallSinceLast) + SEEK_SLACK_SECONDS;
    if (delta > 0 && delta <= allowed) {
      this.s.watchedSeconds += delta;
      this.ranges = addRange(this.ranges, last, position);
    }
    this.lastPosition = position;
    this.maxPosition = Math.max(this.maxPosition ?? position, position);
    this.checkCompletion();
  }

  /** The user (or the player) jumped from one position to another. */
  seek(from: number, to: number): void {
    if (!this.started || !Number.isFinite(from) || !Number.isFinite(to)) return;
    if (Math.abs(to - from) < 1) return;
    this.s.seekCount += 1;
    if (to > from) this.s.seekForwardSeconds += to - from;
    else this.s.seekBackSeconds += from - to;
    this.lastPosition = to;
  }

  pause(): void {
    if (this.started && !this.s.reachedEnd) this.s.pauseCount += 1;
  }

  bufferStart(nowMs: number): void {
    if (!this.started || this.bufferingSince !== null) return;
    this.bufferingSince = nowMs;
    this.s.bufferCount += 1;
  }

  bufferEnd(nowMs: number): void {
    if (this.bufferingSince === null) return;
    this.s.bufferSeconds += Math.max(0, nowMs - this.bufferingSince) / 1000;
    this.bufferingSince = null;
  }

  rateChange(rate: number): void {
    if (!this.started) return;
    this.s.rateChangeCount += 1;
    if (Number.isFinite(rate))
      this.s.maxPlaybackRate = Math.max(this.s.maxPlaybackRate, rate);
  }

  ended(): void {
    if (!this.started) return;
    this.s.reachedEnd = true;
    this.s.completed = true;
  }

  volume(level: number): void {
    if (Number.isFinite(level)) this.s.volume = Math.min(1, Math.max(0, level));
  }

  videoHeight(h: number): void {
    if (h > 0) this.s.maxVideoHeight = Math.max(this.s.maxVideoHeight ?? 0, h);
  }

  tick(t: TickState): void {
    if (!this.started) return;
    const dt = Math.min(Math.max(0, t.dt), 30);
    if (t.playing) {
      this.s.playWallSeconds += dt;
      if (t.visible) this.s.visiblePlaySeconds += dt;
      else this.s.backgroundPlaySeconds += dt;
      if (t.muted) this.s.mutedSeconds += dt;
      if (t.captions) this.s.captionsSeconds += dt;
      if (t.fullscreen) this.s.fullscreenSeconds += dt;
      if (t.pip) this.s.pipSeconds += dt;
      if (t.mini) this.s.miniPlayerSeconds += dt;
    } else if (!this.s.reachedEnd) {
      this.s.pausedSeconds += dt;
    }
  }

  private checkCompletion(): void {
    if (
      this.durationSeconds > 0 &&
      (this.maxPosition ?? 0) >= SESSION_COMPLETION_RATIO * this.durationSeconds
    ) {
      this.s.completed = true;
    }
  }

  snapshot(): MeterSnapshot {
    const covered = this.ranges.reduce((sum, [a, b]) => sum + (b - a), 0);
    const segments = this.ranges.map(
      ([a, b]) => [round(a), round(b)] as [number, number],
    );
    return {
      ...Object.fromEntries(
        Object.entries(this.s).map(([k, v]) => [
          k,
          typeof v === "number" ? round(v) : v,
        ]),
      ),
      startPositionSeconds:
        this.startPosition === undefined
          ? undefined
          : round(this.startPosition),
      endPositionSeconds:
        this.lastPosition === null ? undefined : round(this.lastPosition),
      maxPositionSeconds:
        this.maxPosition === undefined ? undefined : round(this.maxPosition),
      coverageRatio:
        this.durationSeconds > 0
          ? Math.min(1, round(covered / this.durationSeconds))
          : undefined,
      // The ranges grow with every scrub; past the server's cap keep the longest.
      segments:
        segments.length > 400
          ? [...segments]
              .sort((x, y) => y[1] - y[0] - (x[1] - x[0]))
              .slice(0, 400)
              .sort((x, y) => x[0] - y[0])
          : segments,
    } as MeterSnapshot;
  }
}
