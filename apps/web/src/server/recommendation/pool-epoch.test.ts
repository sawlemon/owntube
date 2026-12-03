import { describe, expect, it } from "vitest";
import {
  advancePoolEpoch,
  MIN_ADVANCE_INTERVAL_MS,
  poolEpoch,
} from "./pool-epoch";

describe("advancePoolEpoch", () => {
  it("advances, then waits MIN_ADVANCE_INTERVAL_MS before the next", () => {
    expect(poolEpoch(42)).toBe(0);
    expect(advancePoolEpoch(42, 1_000)).toBe(true);
    expect(poolEpoch(42)).toBe(1);
    expect(advancePoolEpoch(42, 1_000 + MIN_ADVANCE_INTERVAL_MS - 1)).toBe(
      false,
    );
    expect(advancePoolEpoch(42, 1_000 + MIN_ADVANCE_INTERVAL_MS)).toBe(true);
    expect(poolEpoch(42)).toBe(2);
    expect(poolEpoch(43)).toBe(0);
  });
});
