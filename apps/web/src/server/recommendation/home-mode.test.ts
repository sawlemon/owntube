import { describe, expect, it } from "vitest";
import { spaceFavourites } from "@/server/recommendation/favourites";
import {
  AUTO_MAX_SHARE,
  AUTO_MIN_SHARE,
  autoShareFromSittings,
  COMFORT_SHARE,
  type Sitting,
  shareForMode,
  shareForView,
  sittingsWithRepeats,
} from "@/server/recommendation/home-mode";

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 4, 12);

/** `n` sittings an hour apart ending now, the last `repeats` of them rewatches. */
function recent(n: number, repeats: number): Sitting[] {
  return Array.from({ length: n }, (_, i) => ({
    startMs: NOW - (n - i) * HOUR,
    repeat: i >= n - repeats,
  }));
}

/** A long history at the given overall rewatch rate, a month back. */
function history(n: number, rate: number): Sitting[] {
  return Array.from({ length: n }, (_, i) => ({
    startMs: NOW - 30 * 24 * HOUR - i * HOUR,
    repeat: i < n * rate,
  }));
}

describe("sittingsWithRepeats", () => {
  it("marks videos seen before, and folds replays within half an hour", () => {
    const s = sittingsWithRepeats([
      { videoId: "a", startedAtMs: 0 },
      { videoId: "a", startedAtMs: 10 * 60 * 1000 },
      { videoId: "b", startedAtMs: HOUR },
      { videoId: "a", startedAtMs: 5 * HOUR },
    ]);
    expect(s.map((x) => x.repeat)).toEqual([false, false, true]);
  });
});

describe("autoShareFromSittings", () => {
  it("follows a run of rewatching up, and exploring down", () => {
    const base = history(200, 0.2);
    const fixating = autoShareFromSittings([...base, ...recent(12, 11)], NOW);
    const exploring = autoShareFromSittings([...base, ...recent(12, 0)], NOW);
    const usual = autoShareFromSittings([...base, ...recent(12, 2)], NOW);
    expect(fixating).toBeGreaterThan(0.55);
    expect(exploring).toBeLessThan(0.1);
    expect(usual).toBeGreaterThan(0.15);
    expect(usual).toBeLessThan(0.25);
  });

  it("stays near the overall rate with little recent watching", () => {
    expect(
      autoShareFromSittings([...history(100, 0.3), ...recent(1, 1)], NOW),
    ).toBeCloseTo((1 + (31 / 101) * 4) / 5);
    // Nothing at all: the measured 21%.
    expect(autoShareFromSittings([], NOW)).toBeCloseTo(0.21);
  });

  it("keeps within its bounds", () => {
    expect(autoShareFromSittings(recent(12, 12), NOW)).toBe(AUTO_MAX_SHARE);
    expect(autoShareFromSittings(recent(12, 0), NOW)).toBe(AUTO_MIN_SHARE);
  });

  it("ignores sittings older than three days in the recent window", () => {
    const old = recent(12, 12).map((s) => ({
      ...s,
      startMs: s.startMs - 5 * 24 * HOUR,
    }));
    const share = autoShareFromSittings([...history(100, 0.2), ...old], NOW);
    expect(share).toBeCloseTo((12 + 20) / 112);
  });
});

describe("shareForMode and shareForView", () => {
  it("gives explore none, comfort three in four, auto its own", () => {
    expect(shareForMode("explore", 0.4)).toBe(0);
    expect(shareForMode("comfort", 0.4)).toBe(COMFORT_SHARE);
    expect(shareForMode("auto", 0.4)).toBe(0.4);
  });

  it("keeps one Auto share for a page visit", () => {
    expect(shareForView(1, "visit-a", "auto", 0.3)).toBe(0.3);
    expect(shareForView(1, "visit-a", "auto", 0.5)).toBe(0.3);
    expect(shareForView(1, "visit-b", "auto", 0.5)).toBe(0.5);
    // Comfort and Explore never use the kept value.
    expect(shareForView(1, "visit-a", "comfort", 0.75)).toBe(0.75);
  });
});

describe("spaceFavourites at a share", () => {
  const stream = [
    ...Array.from({ length: 40 }, (_, i) => ({ id: `fav${i}`, fav: true })),
    ...Array.from({ length: 40 }, (_, i) => ({ id: `new${i}`, fav: false })),
  ];
  const favShare = (share: number, n: number) =>
    spaceFavourites(stream, (v) => v.fav, share)
      .slice(0, n)
      .filter((v) => v.fav).length / n;

  it("lays out comfort, auto and explore shares on the first page", () => {
    expect(favShare(0.75, 24)).toBeCloseTo(0.75);
    expect(favShare(0.2, 25)).toBeCloseTo(0.2);
    expect(favShare(0, 24)).toBe(0);
  });

  it("ends with the fresh picks: no tail of favourites", () => {
    const out = spaceFavourites(stream, (v) => v.fav, 0.75);
    expect(out[out.length - 1]?.fav).toBe(false);
    expect(out.filter((v) => !v.fav)).toHaveLength(40);
  });

  it("can keep the favourites in a given order (Comfort, past the rotation)", () => {
    const rotated = [...stream].reverse();
    const out = spaceFavourites(rotated, (v) => v.fav, 0.75, stream);
    expect(
      out
        .filter((v) => v.fav)
        .slice(0, 3)
        .map((v) => v.id),
    ).toEqual(["fav0", "fav1", "fav2"]);
    // The new picks keep the rotated order.
    expect(out.find((v) => !v.fav)?.id).toBe("new39");
  });
});
