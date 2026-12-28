/**
 * Play/pause + position intent across a quality-lock source swap.
 *
 * Changing the quality lock swaps the signed manifest URL while the `<video>`
 * element stays mounted. Both playback engines (hls.js, native HLS, dash.js)
 * attach the new source and normally autoplay it — which restarted a video the
 * viewer had deliberately paused. Capture the intent before React commits the
 * new source, and let the engine apply it once for that source.
 */

export type PlaybackSource = { hls: string; dash: string | null };

export type SourceResumeIntent = {
  source: PlaybackSource;
  /** Position to restore, or null when there is nothing useful to seek to. */
  at: number | null;
  playing: boolean;
};

type MediaPosition = Pick<HTMLMediaElement, "currentTime" | "paused" | "ended">;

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
  const hadSource = Boolean(args.previous.hls || args.previous.dash);
  const v = args.video;
  const pending =
    v && hadSource && Number.isFinite(v.currentTime)
      ? {
          source: args.current,
          at: v.currentTime > 0 ? v.currentTime : null,
          playing: !v.paused && !v.ended,
        }
      : null;
  return { previous: args.current, pending };
}

/** The captured intent, if it belongs to `source`. */
export function resumeIntentForSource(
  pending: SourceResumeIntent | null,
  source: PlaybackSource,
): SourceResumeIntent | null {
  return pending && sameSource(pending.source, source) ? pending : null;
}
