import { describe, expect, it } from "vitest";
import {
  clampTime,
  nextKeyboardRate,
  seekPercentFromCode,
} from "@/components/player/player-keyboard-keys";

describe("nextKeyboardRate", () => {
  it("steps by 0.25 between 0.25× and 4×", () => {
    expect(nextKeyboardRate(1, 0.25)).toBe(1.25);
    expect(nextKeyboardRate(1, -0.25)).toBe(0.75);
    expect(nextKeyboardRate(4, 0.25)).toBe(4);
    expect(nextKeyboardRate(0.25, -0.25)).toBe(0.25);
  });

  it("lands on a clean step from an odd speed", () => {
    expect(nextKeyboardRate(1.1 + 0.2, 0.25)).toBe(1.55);
  });
});

describe("seekPercentFromCode", () => {
  it("reads the top row and the numpad by position", () => {
    expect(seekPercentFromCode("Digit0")).toBe(0);
    expect(seekPercentFromCode("Digit5")).toBe(50);
    expect(seekPercentFromCode("Numpad9")).toBe(90);
    expect(seekPercentFromCode("KeyT")).toBeNull();
  });
});

describe("clampTime", () => {
  it("stays inside the video, and only above 0 when the length is unknown", () => {
    expect(clampTime(-1, 100)).toBe(0);
    expect(clampTime(120, 100)).toBe(100);
    expect(clampTime(120, Number.NaN)).toBe(120);
  });
});
