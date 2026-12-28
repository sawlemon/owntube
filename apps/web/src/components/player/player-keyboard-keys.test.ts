import { describe, expect, it } from "vitest";
import {
  chapterJumpTarget,
  clampTime,
  elementOwnsKeys,
  type KeyElement,
  menusSuspendShortcuts,
  nextKeyboardRate,
  seekPercentFromCode,
  shouldIgnorePlayerShortcut,
} from "@/components/player/player-keyboard-keys";

function el(
  tagName: string,
  attrs: Record<string, string> = {},
  closest?: (selector: string) => unknown,
): KeyElement {
  return {
    tagName,
    getAttribute: (name) => attrs[name] ?? null,
    closest,
  };
}

describe("elementOwnsKeys", () => {
  it("recognizes typing controls, sliders and key-owning roles", () => {
    expect(elementOwnsKeys(el("INPUT", { type: "range" }))).toBe(true);
    expect(elementOwnsKeys({ ...el("DIV"), isContentEditable: true })).toBe(
      true,
    );
    expect(elementOwnsKeys(el("BUTTON", { role: "menuitemradio" }))).toBe(true);
    expect(elementOwnsKeys(el("DIV", { role: "menu" }))).toBe(true);
    expect(elementOwnsKeys(el("BUTTON", {}, () => ({ tagName: "DIV" })))).toBe(
      true,
    );
  });

  it("does not claim ordinary player buttons or the tap surface", () => {
    expect(elementOwnsKeys(el("BUTTON"))).toBe(false);
    expect(elementOwnsKeys(el("DIV"))).toBe(false);
  });
});

describe("menusSuspendShortcuts", () => {
  it("is active for the desktop popover, the mobile sheet and the context menu", () => {
    expect(menusSuspendShortcuts({ settingsOpen: true })).toBe(true);
    expect(
      menusSuspendShortcuts({ settingsOpen: false, sheetOpen: true }),
    ).toBe(true);
    expect(
      menusSuspendShortcuts({
        settingsOpen: false,
        sheetOpen: false,
        contextMenuOpen: true,
      }),
    ).toBe(true);
    expect(menusSuspendShortcuts({ settingsOpen: false })).toBe(false);
  });
});

describe("shouldIgnorePlayerShortcut", () => {
  const body = el("BODY");
  const button = el("BUTTON");

  it("leaves every key alone while any menu or sheet is open", () => {
    for (const key of [
      " ",
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "k",
      "j",
      "l",
      "m",
      "f",
      "Escape",
      "5",
    ]) {
      expect(
        shouldIgnorePlayerShortcut({
          menusOpen: true,
          target: button,
          activeElement: button,
          inPlayer: true,
          globalShortcuts: true,
          key,
          code: "Digit5",
        }),
      ).toBe(true);
      expect(
        shouldIgnorePlayerShortcut({
          menusOpen: true,
          target: body,
          activeElement: body,
          inPlayer: false,
          globalShortcuts: true,
          key,
          code: "Digit5",
        }),
      ).toBe(true);
    }
  });

  it("keeps normal player shortcuts when focus is on a plain player button", () => {
    expect(
      shouldIgnorePlayerShortcut({
        menusOpen: false,
        target: button,
        activeElement: button,
        inPlayer: true,
        globalShortcuts: true,
        key: " ",
      }),
    ).toBe(false);
    expect(
      shouldIgnorePlayerShortcut({
        menusOpen: false,
        target: button,
        activeElement: button,
        inPlayer: true,
        globalShortcuts: true,
        key: "ArrowUp",
      }),
    ).toBe(false);
  });

  it("leaves native range-slider arrow keys alone", () => {
    const slider = el("INPUT", { type: "range" });
    expect(
      shouldIgnorePlayerShortcut({
        menusOpen: false,
        target: slider,
        activeElement: slider,
        inPlayer: true,
        globalShortcuts: true,
        key: "ArrowRight",
      }),
    ).toBe(true);
  });

  it("still scopes page shortcuts outside the player to page keys", () => {
    expect(
      shouldIgnorePlayerShortcut({
        menusOpen: false,
        target: body,
        activeElement: body,
        inPlayer: false,
        globalShortcuts: true,
        key: "k",
      }),
    ).toBe(false);
    expect(
      shouldIgnorePlayerShortcut({
        menusOpen: false,
        target: body,
        activeElement: body,
        inPlayer: false,
        globalShortcuts: true,
        key: "Escape",
      }),
    ).toBe(true);
    expect(
      shouldIgnorePlayerShortcut({
        menusOpen: false,
        target: el("BUTTON", { role: "menuitem" }),
        activeElement: el("BUTTON", { role: "menuitem" }),
        inPlayer: false,
        globalShortcuts: true,
        key: " ",
      }),
    ).toBe(true);
  });
});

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
