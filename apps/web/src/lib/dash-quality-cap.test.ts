import { describe, expect, it } from "vitest";
import { dashQualityCapKbps } from "@/lib/dash-quality-cap";

const ladder = [
  { width: 426, height: 240, bitrateInKbit: 300 },
  { width: 1280, height: 720, bitrateInKbit: 2100 },
  { width: 1920, height: 960, bitrateInKbit: 4500 },
  { width: 1920, height: 1080, bitrateInKbit: 6900 },
  { width: 2560, height: 1280, bitrateInKbit: 9500 },
];

describe("dashQualityCapKbps", () => {
  it("keeps both 1080p renditions eligible without allowing the 1440p rung", () => {
    expect(dashQualityCapKbps(ladder, 1080)).toBe(6900);
    expect(dashQualityCapKbps([ladder[2], ladder[4]], 1080)).toBe(4500);
  });

  it("stays below the requested resolution when an exact rung is missing", () => {
    expect(dashQualityCapKbps([ladder[1], ladder[4]], 1080)).toBe(2100);
  });

  it("allows only the lowest bitrate when every available rung exceeds the cap", () => {
    expect(dashQualityCapKbps([ladder[4], ladder[1]], 360)).toBe(2100);
  });

  it("leaves Best available and an empty ladder uncapped", () => {
    expect(dashQualityCapKbps(ladder, null)).toBe(-1);
    expect(dashQualityCapKbps([], 1080)).toBe(-1);
  });
});
