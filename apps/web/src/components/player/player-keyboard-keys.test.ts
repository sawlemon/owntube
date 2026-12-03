import { describe, expect, it } from "vitest";
import {
  chapterJumpTarget,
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

describe("chapterJumpTarget", () => {
  const chapters = [
    { startSeconds: 0 },
    { startSeconds: 60 },
    { startSeconds: 180 },
  ];

  it("goes to the next chapter's start, and nowhere past the last", () => {
    expect(chapterJumpTarget(chapters, 10, 1)).toBe(60);
    expect(chapterJumpTarget(chapters, 60, 1)).toBe(180);
    expect(chapterJumpTarget(chapters, 200, 1)).toBeNull();
  });

  it("goes back to this chapter's start, or the previous one just after a start", () => {
    expect(chapterJumpTarget(chapters, 100, -1)).toBe(60);
    expect(chapterJumpTarget(chapters, 61, -1)).toBe(0);
    expect(chapterJumpTarget(chapters, 1, -1)).toBe(0);
  });

  it("does nothing without chapters", () => {
    expect(chapterJumpTarget([], 10, 1)).toBeNull();
    expect(chapterJumpTarget([{ startSeconds: 0 }], 10, -1)).toBeNull();
  });
});
