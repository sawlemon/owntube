/**
 * Play/pause + position intent across a source swap (quality lock, native
 * session pick, or a DASH → HLS failure fallback).
 *
 * Changing the source swaps the signed manifest URL while the `<video>`
 * element stays mounted. Both playback engines (hls.js, native HLS, dash.js)
 * attach the new source and normally autoplay it — which restarted a video the
 * viewer had deliberately paused, or started one whose autoplay is off.
 * Capture the intent before React commits the new source, and let the engine
 * apply it once for that source.
 *
 * A paused-at-zero element is ambiguous: it may simply be the untouched
 * initial state before a source ever started (for example DASH failing before
 * its first frame), or the viewer may have paused at zero after playing. The
 * trace records that distinction; `currentTime > 0` alone is not a user pause.
 */

export type PlaybackSource = { hls: string; dash: string | null };

export type SourceResumeIntent = {
  source: PlaybackSource;
  /** Position to restore, or null when there is nothing useful to seek to. */
  at: number | null;
  playing: boolean;
};

/** Playback intent observed on the current source's media element. */
export type PlaybackTrace = {
  /** Latest explicit play/pause transition, null before any has happened. */
  intentPlaying: boolean | null;
  /** True once playback actually began (`playing` event) on this source. */
  started: boolean;
};

type MediaPosition = Pick<
  HTMLMediaElement,
  "currentTime" | "paused" | "ended"
> & {
  /**
   * Optional trace fields for callers that track playback transitions. When
   * omitted, `currentTime > 0` is the legacy "started" signal and there is no
   * explicit intent.
   */
  started?: boolean;
  intentPlaying?: boolean | null;
};

/** Stable identity for a source (used to keep a trace tied to its media). */
export function playbackSourceKey(source: PlaybackSource): string {
  return `${source.hls}\0${source.dash ?? ""}`;
}

function sameSource(a: PlaybackSource, b: PlaybackSource): boolean {
  return a.hls === b.hls && a.dash === b.dash;
}

/**
 * Call during render, before React commits the new source, so `video` still
 * holds the previous source's position and paused state. The first real source
 * has no prior source, so initial watch-page autoplay is left untouched.
 *
 * Returns the source to remember for the next render and the pending intent
 * (cleared when the sources did not change, or when no prior source existed).
 *
 * A `pending` intent already captured for the target source is preserved: the
 * DASH error handler snapshots intent before teardown and seeds it there.
 */
export function captureSourceResume(args: {
  previous: PlaybackSource;
  current: PlaybackSource;
  video: MediaPosition | null;
  pending: SourceResumeIntent | null;
}): { previous: PlaybackSource; pending: SourceResumeIntent | null } {
  if (sameSource(args.previous, args.current)) {
    return { previous: args.previous, pending: args.pending };
  }
  if (args.pending && sameSource(args.pending.source, args.current)) {
    return { previous: args.current, pending: args.pending };
  }
  const hadSource = Boolean(args.previous.hls || args.previous.dash);
  const v = args.video;
  if (!v || !hadSource || !Number.isFinite(v.currentTime)) {
    return { previous: args.current, pending: null };
  }
  const started = v.started ?? v.currentTime > 0;
  const intent = v.intentPlaying ?? null;
  // Untouched initial paused element: do not turn "never started" into a
  // deliberate pause. Autoplay (or autoplay-off) remains in charge.
  if (intent === null && !started && v.paused) {
    return { previous: args.current, pending: null };
  }
  // An ended source must not replay itself on a swap just because the last
  // play event was still latched as intent.
  const playing = v.ended ? false : (intent ?? !v.paused);
  return {
    previous: args.current,
    pending: {
      source: args.current,
      at: v.currentTime > 0 ? v.currentTime : null,
      playing,
    },
  };
}

/** The captured intent, if it belongs to `source`. */
export function resumeIntentForSource(
  pending: SourceResumeIntent | null,
  source: PlaybackSource,
): SourceResumeIntent | null {
  return pending && sameSource(pending.source, source) ? pending : null;
}
