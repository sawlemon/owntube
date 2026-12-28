import type { VideoTrack } from "@owntube/playback/tracks";
import { describe, expect, it } from "vitest";
import { qualityHeight, selectVideoTracks } from "./routes.js";

describe("qualityHeight", () => {
  it("is the height of a landscape picture", () => {
    expect(qualityHeight({ width: 1280, height: 720 })).toBe(720);
  });
  it("is the width of a vertical picture (a Short)", () => {
    expect(qualityHeight({ width: 720, height: 1280 })).toBe(720);
    expect(qualityHeight({ width: 360, height: 640 })).toBe(360);
  });
  it("falls back to the height when the width is unknown", () => {
    expect(qualityHeight({ width: 0, height: 480 })).toBe(480);
  });
});

function track(
  id: string,
  height: number,
  family: VideoTrack["family"] = "avc",
  mimeType: VideoTrack["mimeType"] = family === "avc"
    ? "video/mp4"
    : "video/webm",
): VideoTrack {
  return {
    id,
    kind: "video",
    family,
    mimeType,
    codecs: "avc1",
    bitrate: height * 1000,
    contentLength: 1,
    init: { start: 0, end: 0 },
    index: { start: 0, end: 0 },
    width: Math.round((height * 16) / 9),
    height,
    fps: 30,
  };
}

const heights = (tracks: VideoTrack[]) => tracks.map((t) => qualityHeight(t));

describe("selectVideoTracks", () => {
  const all = new Set(["avc", "vp9", "av01"] as const);
  const tracks = [
    track("a1080", 1080, "avc"),
    track("a720", 720, "avc"),
    track("a480", 480, "avc"),
    track("v1080", 1080, "vp9"),
    track("v1440", 1440, "vp9"),
  ];

  it("caps adaptive tracks with maxHeight", () => {
    expect(
      heights(selectVideoTracks(tracks, { families: all, maxHeight: 720 })),
    ).toEqual([720, 480]);
  });

  it("locks to an exact height across families", () => {
    expect(
      heights(selectVideoTracks(tracks, { families: all, height: "1080" })),
    ).toEqual([1080, 1080]);
  });

  it("falls back to the nearest lower rung when the locked height is absent", () => {
    expect(
      heights(selectVideoTracks(tracks, { families: all, height: "900" })),
    ).toEqual([720]);
    expect(
      heights(selectVideoTracks(tracks, { families: all, height: "240" })),
    ).toEqual([480]);
  });

  it("pins best to the highest available rung, and restricts HLS to MP4", () => {
    expect(
      heights(selectVideoTracks(tracks, { families: all, height: "best" })),
    ).toEqual([1440]);
    expect(
      heights(
        selectVideoTracks(tracks, {
          families: all,
          height: "best",
          mp4Only: true,
        }),
      ),
    ).toEqual([1080]);
  });
});
