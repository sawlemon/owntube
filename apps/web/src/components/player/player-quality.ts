"use client";

import type { DashQualityState } from "@/hooks/use-dash-playback";
import type { HlsQualityState } from "@/hooks/use-hls-vod-playback";

export type QualityModel =
  | {
      kind: "progressive";
      index: number;
      setIndex: (i: number, seekSeconds?: number) => void;
      items: { label: string }[];
      /**
       * When item 0 is "Auto": the quality it is playing right now ("720p"),
       * shown as "Auto (720p)". Kept apart from `items` so the menu's item
       * list (and anything keyed on it) stays stable while ABR switches.
       */
      autoPlaying?: string;
      /** Actual playing resolution when it differs from the pinned row's label. */
      actualPlaying?: string;
    }
  | { kind: "none" };

/** A menu row's text: "Auto (720p)" for the Auto row while it is playing something. */
export function qualityItemLabel(quality: QualityModel, i: number): string {
  if (quality.kind !== "progressive") return "";
  const label = quality.items[i]?.label ?? "";
  if (i === 0 && quality.autoPlaying)
    return `${label} (${quality.autoPlaying})`;
  if (
    i === quality.index &&
    quality.actualPlaying &&
    quality.actualPlaying !== label
  ) {
    return `${label} (${quality.actualPlaying})`;
  }
  return label;
}

/**
 * The quality menu for a dash.js stream: a synthetic "Auto" (capped ABR) at
 * index 0, then dash.js's own representations. QualityModel is index-based
 * (menu position) while useDashPlayback works in representation ids (stable
 * regardless of dash.js's bitrate-filtered array reordering) — this is the
 * translation between the two. No selector before the manifest has parsed.
 */
export function dashQualityModel(dash: DashQualityState): QualityModel {
  if (dash.items.length === 0) return { kind: "none" };
  const activeItemIndex = dash.items.findIndex((it) => it.id === dash.activeId);
  return {
    kind: "progressive",
    items: [{ label: "Auto" }, ...dash.items],
    autoPlaying: dash.items[activeItemIndex]?.label,
    index:
      dash.mode === "auto" ? 0 : activeItemIndex >= 0 ? activeItemIndex + 1 : 0,
    setIndex: (i: number) => {
      if (i === 0) {
        dash.setQuality(null);
        return;
      }
      const picked = dash.items[i - 1];
      if (picked) dash.setQuality(picked.id);
    },
  };
}

/**
 * The quality menu for hls.js: "Auto" (hls.js ABR) at index 0, then its
 * levels. Native HLS (iPhone/iPad) has no level API, so no selector there.
 */
export function hlsQualityModel(hls: HlsQualityState): QualityModel {
  if (hls.items.length < 2) return { kind: "none" };
  const activeItemIndex = hls.items.findIndex(
    (it) => it.level === hls.activeLevel,
  );
  return {
    kind: "progressive",
    items: [{ label: "Auto" }, ...hls.items],
    autoPlaying: hls.items[activeItemIndex]?.label,
    index: hls.auto ? 0 : activeItemIndex >= 0 ? activeItemIndex + 1 : 0,
    setIndex: (i: number) => {
      if (i === 0) {
        hls.setLevel(null);
        return;
      }
      const picked = hls.items[i - 1];
      if (picked) hls.setLevel(picked.level);
    },
  };
}

/**
 * The quality menu for native HLS / browsers with no level API, built from the
 * resolutions the master playlist offers (or Auto + the playing resolution when
 * the playlist can't be read). Selection is session-only; `onChange` must not
 * persist the account quality lock.
 */
export function nativeQualityModel({
  options,
  value,
  playingLabel,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  playingLabel?: string | null;
  onChange: (value: string) => void;
}): QualityModel {
  if (options.length < 2) return { kind: "none" };
  const found = options.findIndex((o) => o.value === value);
  const actual = playingLabel || undefined;
  return {
    kind: "progressive",
    items: options,
    index: found >= 0 ? found : 0,
    autoPlaying: actual,
    actualPlaying: actual,
    setIndex: (i) => {
      const picked = options[i];
      if (picked) onChange(picked.value);
    },
  };
}

export type AudioModel =
  | {
      kind: "tracks";
      index: number;
      setIndex: (i: number) => void;
      items: { label: string }[];
    }
  | { kind: "none" };

export function qualityShortLabel(quality: QualityModel): string {
  if (quality.kind === "progressive") {
    const raw = qualityItemLabel(quality, quality.index);
    const head = raw.split(/\s*·\s*/)[0]?.trim() ?? raw;
    return head || "—";
  }
  return "—";
}
