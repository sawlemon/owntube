import type { VideoFamily, VideoTrack } from "@owntube/playback/tracks";
import { describe, expect, it } from "vitest";
import { selectDashFamily } from "./dash-family.ts";

function track(
  family: VideoFamily,
  height: number,
  bitrate: number,
  fps = 60,
): VideoTrack {
  return {
    kind: "video",
    family,
    id: `${family}-${height}`,
    width: Math.round((height * 16) / 9),
    height,
    fps,
    bitrate,
    mimeType: family === "vp9" ? "video/webm" : "video/mp4",
    codecs: family,
    contentLength: 1000,
    init: { start: 0, end: 100 },
    index: { start: 101, end: 200 },
  };
}

const avc = [track("avc", 480, 1_150_000, 30), track("avc", 1080, 5_840_000)];
const vp9 = [track("vp9", 1080, 32_420_000), track("vp9", 1440, 40_000_000)];
const av1 = [track("av01", 1080, 13_410_000)];

describe("selectDashFamily", () => {
  it("uses the lighter 1080p60 track and preserves its lower rungs", () => {
    expect(selectDashFamily([...vp9, ...av1, ...avc], 1080)).toEqual(avc);
  });

  it("does not hardcode AVC when another codec is cheaper at the same quality", () => {
    const lighter = track("av01", 1080, 3_000_000);
    expect(selectDashFamily([...avc, lighter], 1080)).toEqual([lighter]);
  });

  it("preserves the highest available resolution in Best mode", () => {
    expect(selectDashFamily([...avc, ...vp9], Infinity)).toEqual(vp9);
  });

  it("prefers an available rung under the ceiling and handles an empty ladder", () => {
    expect(selectDashFamily([...avc, ...vp9], 720)).toEqual(avc);
    expect(selectDashFamily([], 1080)).toEqual([]);
  });
});
