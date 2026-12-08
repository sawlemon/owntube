import { describe, expect, it } from "vitest";
import type { SponsorBlockSegment } from "@/lib/sponsorblock";
import { createSponsorBlockAutoSkipper } from "@/lib/sponsorblock-auto-skip";

const mainSponsor: SponsorBlockSegment = {
  uuid: "test-main-sponsor",
  category: "sponsor",
  startSeconds: 109.553,
  endSeconds: 182.725,
};

function start(segments = [mainSponsor]) {
  const skip = createSponsorBlockAutoSkipper();
  return (currentTime: number, now: number) =>
    skip({ currentTime, now, segments });
}

describe("SponsorBlock auto-skip seeks", () => {
  it("retries when a seek leaves playback inside the reported sponsor range", () => {
    const tick = start();
    expect(tick(110, 0)?.seekTo).toBeCloseTo(182.775);
    expect(tick(110.25, 250)).toBeNull();
    expect(tick(110.8, 800)?.seekTo).toBeCloseTo(182.775);
    expect(tick(182.8, 900)).toBeNull();
  });

  it("limits retries for a stuck seek and rearms on re-entry", () => {
    const tick = start();
    expect(tick(110, 0)).not.toBeNull();
    expect(tick(110, 750)).not.toBeNull();
    expect(tick(110, 1500)).not.toBeNull();
    expect(tick(110, 5000)).toBeNull();
    expect(tick(100, 5500)).toBeNull();
    expect(tick(111, 6000)).not.toBeNull();
  });

  it("skips the same range again after a successful seek and rewind", () => {
    const tick = start();
    expect(tick(110, 0)).not.toBeNull();
    expect(tick(183, 200)).toBeNull();
    expect(tick(110, 700)).not.toBeNull();
  });

  it("only auto-jumps to a highlight once after it lands", () => {
    const tick = start([
      {
        uuid: "test-highlight",
        category: "poi_highlight",
        startSeconds: 42,
        endSeconds: 42,
      },
    ]);
    expect(tick(10, 0)?.seekTo).toBe(42);
    expect(tick(11, 800)?.seekTo).toBe(42);
    expect(tick(42, 1000)).toBeNull();
    expect(tick(10, 2000)).toBeNull();
  });
});
