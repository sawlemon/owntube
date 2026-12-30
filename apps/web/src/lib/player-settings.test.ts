import { describe, expect, it } from "vitest";
import {
  captionOptionValue,
  captionStyleVars,
  DEFAULT_CAPTION_STYLE,
  nativeLoopEnabled,
  nativeQualityBaseline,
  nativeQualityFromLock,
  nativeQualityOptions,
  nativeQualityParams,
  normalizeCaptionStyle,
  normalizePlaybackRate,
  parseHlsMasterVariants,
  sleepTimerMenuValue,
  sleepTimerOptions,
  speedChipLabel,
  speedDisplayValue,
  speedMenuValue,
  stripQualityParams,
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

describe("native HLS session quality helpers", () => {
  const master = [
    "#EXTM3U",
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Original",URI="a.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,CODECS="avc1.640028"',
    "720.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360",
    "360.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080",
    "1080.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720",
    "720-alt.m3u8",
    "",
  ].join("\n");

  it("parses only video variant resolutions from a master playlist", () => {
    expect(parseHlsMasterVariants(master)).toEqual([
      { width: 1280, height: 720 },
      { width: 640, height: 360 },
      { width: 1920, height: 1080 },
      { width: 1280, height: 720 },
    ]);
  });

  it("lists only offered rungs in ascending order under Auto and Best available", () => {
    const options = nativeQualityOptions(parseHlsMasterVariants(master));
    expect(options).toEqual([
      { value: "auto", label: "Auto" },
      { value: "360", label: "360p" },
      { value: "720", label: "720p" },
      { value: "1080", label: "1080p" },
      { value: "best", label: "Best available" },
    ]);
  });

  it("degrades to Auto plus the actual resolution when the master is unreadable", () => {
    expect(nativeQualityOptions([])).toEqual([
      { value: "auto", label: "Auto" },
    ]);
    expect(nativeQualityOptions([], { width: 1280, height: 720 })).toEqual([
      { value: "auto", label: "Auto" },
      { value: "720", label: "720p" },
    ]);
    // Vertical shorts are named by their short side.
    expect(nativeQualityOptions([], { width: 720, height: 1280 })).toEqual([
      { value: "auto", label: "Auto" },
      { value: "720", label: "720p" },
    ]);
  });

  it("seeds the session pick from the account lock and matches the nearest lower rung", () => {
    const options = nativeQualityOptions(parseHlsMasterVariants(master));
    expect(nativeQualityFromLock("off", options)).toBe("auto");
    expect(nativeQualityFromLock("best", options)).toBe("best");
    expect(nativeQualityFromLock("720p", options)).toBe("720");
    expect(nativeQualityFromLock("480p", options)).toBe("360");
    expect(nativeQualityFromLock("1080p", [])).toBe("auto");
  });

  it("keeps the baseline manifest quality independent of discovered variants", () => {
    expect(nativeQualityBaseline("off")).toBe("auto");
    expect(nativeQualityBaseline("best")).toBe("best");
    expect(nativeQualityBaseline("720p")).toBe("720");
    expect(nativeQualityBaseline("1080p")).toBe("1080");
    expect(nativeQualityBaseline("480p")).toBe("480");
    // The baseline URL does not depend on options arriving; the menu still
    // maps the lock to the offered nearest-lower rung separately.
    const options = nativeQualityOptions(parseHlsMasterVariants(master));
    expect(nativeQualityParams(nativeQualityBaseline("480p"), 1080)).toEqual({
      height: "480",
    });
    expect(nativeQualityFromLock("480p", options)).toBe("360");
  });

  it("maps session picks to manifest params without touching the persistent lock", () => {
    expect(nativeQualityParams("auto", 1080)).toEqual({ maxHeight: "1080" });
    expect(nativeQualityParams("auto", null)).toEqual({});
    expect(nativeQualityParams("720", 1080)).toEqual({ height: "720" });
    expect(nativeQualityParams("best", 720)).toEqual({ height: "best" });
  });

  it("strips quality filters from a signed URL while keeping its signature", () => {
    expect(
      stripQualityParams(
        "/media/v/x/master.m3u8?exp=123&sig=abc.def&height=720&maxHeight=1080",
      ),
    ).toBe("/media/v/x/master.m3u8?exp=123&sig=abc.def");
    expect(stripQualityParams("/media/v/x/master.m3u8?exp=123&sig=abc")).toBe(
      "/media/v/x/master.m3u8?exp=123&sig=abc",
    );
  });
});
