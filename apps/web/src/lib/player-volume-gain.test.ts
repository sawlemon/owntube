import { describe, expect, it } from "vitest";
import {
  appliedUiVolume,
  gainToUiVolume,
  playbackRateVolumeAttenuation,
  uiVolumeToGain,
  volumeGainFor,
} from "@/lib/player-volume-gain";

describe("player-volume-gain", () => {
  it("round-trips UI → gain → UI", () => {
    for (const ui of [0, 0.05, 0.25, 0.5, 0.75, 1]) {
      const g = uiVolumeToGain(ui);
      const back = gainToUiVolume(g);
      expect(back).toBeCloseTo(ui, 5);
    }
  });

  it("softens mid-range vs linear", () => {
    expect(uiVolumeToGain(0.5)).toBeLessThan(0.5);
    expect(uiVolumeToGain(1)).toBe(1);
  });

  it("attenuates gain only above 1×", () => {
    expect(playbackRateVolumeAttenuation(1)).toBe(1);
    expect(playbackRateVolumeAttenuation(0.75)).toBe(1);
    expect(playbackRateVolumeAttenuation(1.75)).toBeCloseTo(
      1 / Math.sqrt(1.75),
      5,
    );
    expect(playbackRateVolumeAttenuation(2)).toBeCloseTo(1 / (2 * 1.3), 5);
    expect(playbackRateVolumeAttenuation(4)).toBeCloseTo(1 / (4 * 1.3), 5);
  });

  describe("volumeGainFor", () => {
    it("keeps full loudness at any speed when the limiter is active", () => {
      expect(volumeGainFor(1, 2, true)).toBe(uiVolumeToGain(1));
      expect(volumeGainFor(0.5, 4, true)).toBe(uiVolumeToGain(0.5));
      expect(volumeGainFor(0.5, 1, true)).toBe(uiVolumeToGain(0.5));
    });

    it("falls back to rate attenuation when the limiter is inactive", () => {
      expect(volumeGainFor(1, 2, false)).toBeCloseTo(
        uiVolumeToGain(1) * playbackRateVolumeAttenuation(2),
        5,
      );
      // At 1× the fallback equals the plain gain (attenuation is 1).
      expect(volumeGainFor(0.5, 1, false)).toBeCloseTo(uiVolumeToGain(0.5), 5);
    });

    it("is louder at 2× with the limiter than without", () => {
      expect(volumeGainFor(1, 2, true)).toBeGreaterThan(
        volumeGainFor(1, 2, false),
      );
    });
  });

  describe("appliedUiVolume (slider display)", () => {
    it("round-trips the applied gain back to the UI position at any rate", () => {
      for (const rate of [0.5, 1, 1.75, 2, 4]) {
        for (const ui of [0.1, 0.48, 0.8, 1]) {
          const gain = volumeGainFor(ui, rate, false);
          expect(appliedUiVolume(gain, rate)).toBeCloseTo(ui, 5);
        }
      }
    });

    it("does not collapse a high stored volume toward the bottom", () => {
      // The bug: raw element gain (ui 0.48 -> ~0.32) shown as the slider
      // value made the first drag jump down. The applied position is 0.48.
      const gain = volumeGainFor(0.48, 1, false);
      expect(gain).toBeLessThan(0.48);
      expect(appliedUiVolume(gain, 1)).toBeCloseTo(0.48, 5);
    });
  });
});
