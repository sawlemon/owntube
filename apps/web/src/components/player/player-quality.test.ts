import { describe, expect, it, vi } from "vitest";
import {
  dashQualityModel,
  hlsQualityModel,
  nativeQualityModel,
  qualityItemLabel,
  qualityShortLabel,
} from "@/components/player/player-quality";
import type { DashQualityState } from "@/hooks/use-dash-playback";
import type { HlsQualityState } from "@/hooks/use-hls-vod-playback";

function dash(over: Partial<DashQualityState>): DashQualityState {
  return {
    items: [
      { id: "243", label: "360p" },
      { id: "247", label: "720p" },
      { id: "248", label: "1080p" },
    ],
    activeId: "247",
    mode: "auto",
    setQuality: vi.fn(),
    audio: { items: [], index: 0, setIndex: vi.fn() },
    ...over,
  };
}

function hls(over: Partial<HlsQualityState>): HlsQualityState {
  return {
    items: [
      { level: 0, label: "360p" },
      { level: 1, label: "720p" },
      { level: 2, label: "1080p" },
    ],
    activeLevel: 0,
    auto: true,
    setLevel: vi.fn(),
    ...over,
  };
}

describe("quality menu labels", () => {
  it("shows what Auto is playing after Auto", () => {
    const q = dashQualityModel(dash({}));
    expect(qualityItemLabel(q, 0)).toBe("Auto (720p)");
    expect(qualityShortLabel(q)).toBe("Auto (720p)");
    // The item list itself stays "Auto", so keys built from it don't churn.
    expect(q.kind === "progressive" && q.items[0]?.label).toBe("Auto");
  });

  it("shows plain Auto before anything is playing", () => {
    expect(
      qualityItemLabel(dashQualityModel(dash({ activeId: null })), 0),
    ).toBe("Auto");
  });

  it("names a pinned quality without the Auto suffix", () => {
    const q = dashQualityModel(dash({ mode: "manual", activeId: "248" }));
    expect(q.kind === "progressive" && q.index).toBe(3);
    expect(qualityShortLabel(q)).toBe("1080p");
    expect(qualityItemLabel(q, 0)).toBe("Auto (1080p)");
  });
});

describe("hlsQualityModel", () => {
  it("lists hls.js levels after Auto and follows the playing level", () => {
    const q = hlsQualityModel(hls({ activeLevel: 2 }));
    expect(q.kind).toBe("progressive");
    if (q.kind !== "progressive") return;
    expect(q.items.map((i) => i.label)).toEqual([
      "Auto",
      "360p",
      "720p",
      "1080p",
    ]);
    expect(q.index).toBe(0);
    expect(qualityShortLabel(q)).toBe("Auto (1080p)");
  });

  it("pins a level and hands back to ABR", () => {
    const state = hls({});
    const q = hlsQualityModel(state);
    if (q.kind !== "progressive") throw new Error("no menu");
    q.setIndex(2);
    expect(state.setLevel).toHaveBeenLastCalledWith(1);
    q.setIndex(0);
    expect(state.setLevel).toHaveBeenLastCalledWith(null);
  });

  it("marks the pinned level when not on Auto", () => {
    const q = hlsQualityModel(hls({ auto: false, activeLevel: 1 }));
    expect(q.kind === "progressive" && q.index).toBe(2);
  });

  it("has no menu without levels to choose from (native HLS)", () => {
    expect(hlsQualityModel(hls({ items: [] })).kind).toBe("none");
  });
});

describe("nativeQualityModel", () => {
  const options = [
    { value: "auto", label: "Auto" },
    { value: "360", label: "360p" },
    { value: "720", label: "720p" },
    { value: "best", label: "Best available" },
  ];

  it("shows the actual playing resolution on the Auto row", () => {
    const q = nativeQualityModel({
      options,
      value: "auto",
      playingLabel: "720p",
      onChange: vi.fn(),
    });
    expect(q.kind === "progressive" && q.index).toBe(0);
    expect(qualityItemLabel(q, 0)).toBe("Auto (720p)");
    expect(qualityShortLabel(q)).toBe("Auto (720p)");
  });

  it("selects a session rung and reports its value without persisting", () => {
    const onChange = vi.fn();
    const q = nativeQualityModel({
      options,
      value: "720",
      playingLabel: "720p",
      onChange,
    });
    if (q.kind !== "progressive") throw new Error("no menu");
    expect(q.index).toBe(2);
    expect(qualityItemLabel(q, 2)).toBe("720p");
    expect(qualityShortLabel(q)).toBe("720p");
    q.setIndex(3);
    expect(onChange).toHaveBeenLastCalledWith("best");
    q.setIndex(0);
    expect(onChange).toHaveBeenLastCalledWith("auto");
  });

  it("shows actual resolution when it differs from the pinned row", () => {
    const q = nativeQualityModel({
      options,
      value: "best",
      playingLabel: "360p",
      onChange: vi.fn(),
    });
    expect(qualityItemLabel(q, 3)).toBe("Best available (360p)");
    expect(qualityShortLabel(q)).toBe("Best available (360p)");
  });

  it("has no menu when only Auto is determinable", () => {
    expect(
      nativeQualityModel({
        options: [{ value: "auto", label: "Auto" }],
        value: "auto",
        onChange: vi.fn(),
      }).kind,
    ).toBe("none");
  });
});
