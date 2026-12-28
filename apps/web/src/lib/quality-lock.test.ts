import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUALITY_LOCK,
  playbackQualityParams,
  qualityLockSchema,
  qualityLockTarget,
  withQueryParams,
} from "@/lib/quality-lock";

describe("quality lock", () => {
  it("maps lock values to target heights", () => {
    expect(qualityLockTarget("off")).toBeNull();
    expect(qualityLockTarget("best")).toBe("best");
    expect(qualityLockTarget("1080p")).toBe(1080);
    expect(qualityLockTarget("720p")).toBe(720);
    expect(qualityLockTarget("480p")).toBe(480);
    expect(qualityLockTarget("360p")).toBe(360);
  });

  it("pins a locked rung and otherwise caps adaptive HLS by default quality", () => {
    expect(playbackQualityParams("720p", 1080)).toEqual({ height: "720" });
    expect(playbackQualityParams("best", 720)).toEqual({ height: "best" });
    expect(playbackQualityParams("off", 1080)).toEqual({ maxHeight: "1080" });
    expect(playbackQualityParams("off", null)).toEqual({});
  });

  it("accepts valid settings values and rejects unknown ones", () => {
    expect(qualityLockSchema.parse(DEFAULT_QUALITY_LOCK)).toBe("off");
    expect(qualityLockSchema.safeParse("1440p").success).toBe(false);
  });

  it("appends parameters to a signed URL without dropping its query", () => {
    expect(
      withQueryParams("/media/v/x/master.m3u8?exp=1&sig=abc", {
        height: "720",
      }),
    ).toBe("/media/v/x/master.m3u8?exp=1&sig=abc&height=720");
    expect(withQueryParams("/media/v/x/master.m3u8", { height: "best" })).toBe(
      "/media/v/x/master.m3u8?height=best",
    );
    expect(withQueryParams("/media/v/x/master.m3u8", {})).toBe(
      "/media/v/x/master.m3u8",
    );
  });
});
