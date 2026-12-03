/**
 * A per-user offset for the candidate windows (the slice of subscriptions and
 * keywords each pool build fetches, see collect-tagged-candidates.ts). The
 * windows otherwise move once a day, so a user who has already been shown most
 * of the pool would see the same videos reshuffled until tomorrow. Advancing
 * the offset makes the next build fetch the next slice instead.
 *
 * Kept in memory: a restart falls back to the daily windows.
 */

/** Advances at most this often per user: each one fetches a new slice upstream. */
export const MIN_ADVANCE_INTERVAL_MS = 3 * 60 * 1000;

const epochs = new Map<number, { epoch: number; advancedAt: number }>();

export function poolEpoch(userId: number): number {
  return epochs.get(userId)?.epoch ?? 0;
}

/** Moves the user's windows on by one slice; false when one moved too recently. */
export function advancePoolEpoch(userId: number, now = Date.now()): boolean {
  const prev = epochs.get(userId);
  if (prev && now - prev.advancedAt < MIN_ADVANCE_INTERVAL_MS) return false;
  epochs.set(userId, { epoch: (prev?.epoch ?? 0) + 1, advancedAt: now });
  return true;
}
