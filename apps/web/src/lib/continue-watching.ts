/**
 * Continue watching: started in earnest, but not yet (nearly) done. The same
 * bounds as the TV's row (apps/tv/src/lib/watch-progress.tsx), so a video left
 * part-way shows up on both.
 */
export const CONTINUE_MIN_FRACTION = 0.05;
export const CONTINUE_MAX_FRACTION = 0.9;

export function isContinueWatching(row: {
  completed: number;
  positionSeconds: number;
  videoDurationSeconds: number;
}): boolean {
  if (row.completed || row.videoDurationSeconds <= 0) return false;
  const fraction = row.positionSeconds / row.videoDurationSeconds;
  return fraction > CONTINUE_MIN_FRACTION && fraction < CONTINUE_MAX_FRACTION;
}
