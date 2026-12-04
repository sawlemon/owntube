import type { VideoTrack } from "@owntube/playback/tracks";

function displayHeight(track: VideoTrack): number {
  return Math.max(
    Math.min(track.width, track.height),
    (Math.max(track.width, track.height) * 9) / 16,
  );
}

/** Choose one ladder by achievable resolution, then frame rate and bitrate. */
export function selectDashFamily(
  tracks: VideoTrack[],
  targetHeight: number,
): VideoTrack[] {
  const ceiling = targetHeight * 1.04; // Allow the same size rounding as the quality menu.
  const best = [...tracks].sort((a, b) => {
    const ah = displayHeight(a);
    const bh = displayHeight(b);
    const aFits = ah <= ceiling;
    const bFits = bh <= ceiling;
    if (aFits !== bFits) return aFits ? -1 : 1;
    return (
      (aFits ? bh - ah : ah - bh) || b.fps - a.fps || a.bitrate - b.bitrate
    );
  })[0];
  return best ? tracks.filter((t) => t.family === best.family) : [];
}
