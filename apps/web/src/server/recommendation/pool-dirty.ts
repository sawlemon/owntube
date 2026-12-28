/**
 * Coalesces feedback-driven recommendation pool invalidations (likes, saves,
 * watched videos). A feedback action marks the user's pool dirty instead of
 * clearing it and forcing a rebuild on the next read: the cached pool keeps
 * answering until `minRebuildIntervalMs` has elapsed since it was built, and
 * any number of actions in between collapse into one dirty mark and one later
 * rebuild.
 */
export const POOL_DIRTY_MIN_REBUILD_MS = 60_000;

export type PoolDirtyMark = { at: number; token: number };

export type PoolDirtyTracker = ReturnType<typeof createPoolDirtyTracker>;

export function createPoolDirtyTracker(
  options: {
    minRebuildIntervalMs?: number;
    now?: () => number;
  } = {},
) {
  const minRebuildIntervalMs =
    options.minRebuildIntervalMs ?? POOL_DIRTY_MIN_REBUILD_MS;
  const now = options.now ?? Date.now;
  const userMarks = new Map<number, PoolDirtyMark>();
  let globalMark: PoolDirtyMark | undefined;
  let nextToken = 1;

  function isValidUser(userId: number | null | undefined): userId is number {
    return typeof userId === "number" && Number.isFinite(userId) && userId > 0;
  }

  function pending(userId?: number): PoolDirtyMark | undefined {
    return (
      (isValidUser(userId) ? userMarks.get(userId) : undefined) ?? globalMark
    );
  }

  return {
    /**
     * Marks a user's pool dirty (or every pool when no valid id). Repeated
     * marks collapse into one pending mark but get a fresh token, so a build
     * that started before the latest action will not clear it.
     */
    mark(userId?: number): void {
      if (isValidUser(userId)) {
        const prev = userMarks.get(userId);
        userMarks.set(userId, {
          at: prev?.at ?? now(),
          token: nextToken++,
        });
      } else {
        globalMark = {
          at: globalMark?.at ?? now(),
          token: nextToken++,
        };
      }
    },

    pendingToken(userId: number): number | undefined {
      return pending(userId)?.token;
    },

    hasPending(userId: number): boolean {
      return pending(userId) !== undefined;
    },

    /**
     * Whether a cached pool built at `builtAt` should start a (background)
     * rebuild now: a mark is pending and the pool is past the grace interval.
     */
    shouldRebuild(userId: number, builtAt: number): boolean {
      if (!pending(userId)) return false;
      return now() - builtAt >= minRebuildIntervalMs;
    },

    /**
     * Clears the pending mark after a build if no newer action replaced it.
     * A stale token leaves the mark in place so the next read rebuilds again.
     */
    clearIfUnchanged(userId: number, token: number | undefined): void {
      if (token === undefined) return;
      const own = userMarks.get(userId);
      if (own?.token === token) {
        userMarks.delete(userId);
        return;
      }
      if (globalMark?.token === token) globalMark = undefined;
    },

    /** Drops pending marks on a hard cache clear. */
    clear(userId?: number): void {
      if (isValidUser(userId)) {
        userMarks.delete(userId);
        return;
      }
      userMarks.clear();
      globalMark = undefined;
    },
  };
}
