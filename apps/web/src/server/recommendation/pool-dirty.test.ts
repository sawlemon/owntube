import { describe, expect, it } from "vitest";
import {
  POOL_DIRTY_MIN_REBUILD_MS,
  RECOMMENDATION_POOL_CACHE_TTL_MS,
} from "@/server/recommendation/engine";
import { createPoolDirtyTracker } from "./pool-dirty";

describe("pool dirty tracker", () => {
  it("coalesces repeated marks and waits for the grace interval", () => {
    let now = 1_000_000;
    const tracker = createPoolDirtyTracker({
      minRebuildIntervalMs: 60_000,
      now: () => now,
    });
    const builtAt = now - 10_000;
    const first = tracker.pendingToken(7);
    expect(first).toBeUndefined();
    expect(tracker.shouldRebuild(7, builtAt)).toBe(false);

    tracker.mark(7);
    const token = tracker.pendingToken(7);
    tracker.mark(7);
    expect(tracker.pendingToken(7)).not.toBe(token);
    expect(tracker.hasPending(7)).toBe(true);
    // The pool was built only 10s ago: keep serving it.
    expect(tracker.shouldRebuild(7, builtAt)).toBe(false);

    now += 50_000;
    expect(tracker.shouldRebuild(7, builtAt)).toBe(true);
  });

  it("only clears matching tokens so a stale build cannot hide a newer action", () => {
    const tracker = createPoolDirtyTracker({ now: () => 1_000_000 });
    tracker.mark(7);
    const first = tracker.pendingToken(7);
    tracker.mark(7);
    const second = tracker.pendingToken(7);
    expect(second).not.toBe(first);

    tracker.clearIfUnchanged(7, first);
    expect(tracker.hasPending(7)).toBe(true);
    tracker.clearIfUnchanged(7, second);
    expect(tracker.hasPending(7)).toBe(false);
  });

  it("applies a global mark to every user and clears per user", () => {
    const tracker = createPoolDirtyTracker({ now: () => 1_000_000 });
    tracker.mark();
    expect(tracker.hasPending(7)).toBe(true);
    const token = tracker.pendingToken(7);
    tracker.mark(8);
    tracker.clearIfUnchanged(7, token);
    expect(tracker.hasPending(7)).toBe(false);
    expect(tracker.hasPending(8)).toBe(true);
    tracker.clear();
    expect(tracker.hasPending(8)).toBe(false);
  });
});

describe("recommendation pool TTL", () => {
  it("outlasts the default 15-minute warm cycle and exceeds the dirty grace", () => {
    const DEFAULT_WARM_INTERVAL_MS = 15 * 60_000;
    expect(RECOMMENDATION_POOL_CACHE_TTL_MS).toBeGreaterThanOrEqual(
      DEFAULT_WARM_INTERVAL_MS,
    );
    expect(RECOMMENDATION_POOL_CACHE_TTL_MS).toBeGreaterThan(
      POOL_DIRTY_MIN_REBUILD_MS,
    );
  });
});
