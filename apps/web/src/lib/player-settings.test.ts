import { describe, expect, it } from "vitest";
import {
  captionOptionValue,
  captionStyleVars,
  DEFAULT_CAPTION_STYLE,
  nativeLoopEnabled,
  nativeQualityMenuValue,
  normalizeCaptionStyle,
  normalizePlaybackRate,
  sleepTimerMenuValue,
  sleepTimerOptions,
  speedChipLabel,
  speedDisplayValue,
  speedMenuValue,
} from "@/lib/player-settings";

describe("playback speed helpers", () => {
  it("clamps and snaps the slider rate to 0.05 steps", () => {
    expect(normalizePlaybackRate(9)).toBe(2);
    expect(normalizePlaybackRate(0)).toBe(0.25);
    expect(normalizePlaybackRate(1.07)).toBe(1.05);
    expect(normalizePlaybackRate(Number.NaN)).toBe(1);
  });

  it("formats the panel, chip and row values like YouTube", () => {
    expect(speedDisplayValue(1)).toBe("1.00x");
    expect(speedDisplayValue(1.5)).toBe("1.50x");
    expect(speedChipLabel(1)).toBe("1x");
    expect(speedChipLabel(1.25)).toBe("1.25x");
    expect(speedMenuValue(1)).toBe("Normal");
    expect(speedMenuValue(1.75)).toBe("1.75x");
  });
});

describe("caption style helpers", () => {
  it("sanitizes unknown or malformed values", () => {
    expect(
      normalizeCaptionStyle({
        fontColor: "Orange" as never,
        fontSizePct: 999,
        backgroundOpacityPct: 50,
        edgeStyle: "Outline",
      }),
    ).toEqual({
      ...DEFAULT_CAPTION_STYLE,
      backgroundOpacityPct: 50,
      edgeStyle: "Outline",
    });
    expect(normalizeCaptionStyle(null)).toEqual(DEFAULT_CAPTION_STYLE);
  });

  it("prints the current option labels", () => {
    expect(captionOptionValue(DEFAULT_CAPTION_STYLE, "fontColor")).toBe(
      "White",
    );
    expect(captionOptionValue(DEFAULT_CAPTION_STYLE, "fontSizePct")).toBe(
      "100%",
    );
    expect(
      captionOptionValue(DEFAULT_CAPTION_STYLE, "backgroundOpacityPct"),
    ).toBe("75%");
  });

  it("maps the style to CSS custom properties", () => {
    const vars = captionStyleVars({
      ...DEFAULT_CAPTION_STYLE,
      fontColor: "Yellow",
      fontOpacityPct: 75,
      backgroundOpacityPct: 50,
      windowColor: "Blue",
      windowOpacityPct: 25,
      fontSizePct: 150,
      edgeStyle: "Outline",
    });
    expect(vars["--ot-cap-color"]).toBe("rgba(255, 255, 0, 0.75)");
    expect(vars["--ot-cap-line-bg"]).toBe("rgba(0, 0, 0, 0.5)");
    expect(vars["--ot-cap-window-bg"]).toBe("rgba(0, 0, 255, 0.25)");
    expect(vars["--ot-cap-scale"]).toBe("1.5");
    expect(vars["--ot-cap-shadow"]).toContain("rgba(0, 0, 0, 0.85)");
  });
});

describe("sleep timer helpers", () => {
  it("lists the standard durations and end-of-video remaining minutes", () => {
    const options = sleepTimerOptions(1120, 25);
    expect(options.map((o) => o.value)).toEqual([
      "off",
      "10",
      "15",
      "20",
      "30",
      "45",
      "60",
      "end",
    ]);
    expect(options[0].label).toBe("Off");
    expect(options.at(-1)?.label).toBe("End of video 19 min");
  });

  it("shows remaining minutes and off/end labels", () => {
    expect(sleepTimerMenuValue({ kind: "off" })).toBe("Off");
    expect(sleepTimerMenuValue({ kind: "end" })).toBe("End of video");
    expect(
      sleepTimerMenuValue(
        {
          kind: "minutes",
          minutes: 30,
          endsAt: 1_000_000 + 29.2 * 60_000,
        },
        1_000_000,
      ),
    ).toBe("30 min");
  });
});

describe("native loop vs sleep timer", () => {
  it("lets Loop work when the sleep timer is off or a minutes timer is active", () => {
    expect(nativeLoopEnabled(true, "off")).toBe(true);
    expect(nativeLoopEnabled(true, "minutes")).toBe(true);
    expect(nativeLoopEnabled(false, "off")).toBe(false);
  });

  it("suppresses native loop for the end-of-video timer so `ended` can fire", () => {
    expect(nativeLoopEnabled(true, "end")).toBe(false);
    expect(nativeLoopEnabled(false, "end")).toBe(false);
  });
});

describe("native quality lock labels", () => {
  it("uses Auto / Best / resolution for the folder row", () => {
    expect(nativeQualityMenuValue("off")).toBe("Auto");
    expect(nativeQualityMenuValue("best")).toBe("Best");
    expect(nativeQualityMenuValue("720p")).toBe("720p");
  });
});
