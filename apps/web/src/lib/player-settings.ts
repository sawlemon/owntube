/**
 * Model for the YouTube-style player settings panel: playback-speed presets,
 * caption formatting options, sleep timer labels and the native-HLS quality
 * picker. Kept free of React/DOM so the menu and the player share one source
 * of truth and the formatting is unit-tested.
 */

import { qualityLabel, qualityLabelHeight } from "@/lib/quality-label";
import { type QualityLock, qualityLockTarget } from "@/lib/quality-lock";

export const MIN_PLAYBACK_RATE = 0.25;
export const MAX_PLAYBACK_RATE = 2;
export const PLAYBACK_RATE_STEP = 0.05;

/** Desktop YouTube's visible speed chips (with the 1x "Normal" caption). */
export const DESKTOP_SPEED_PRESETS = [1, 1.25, 1.5, 2] as const;
/** Touch YouTube's speed chips. */
export const MOBILE_SPEED_PRESETS = [0.5, 1, 1.25, 1.5, 1.75, 2] as const;

/** Clamp/snap an arbitrary rate from the slider or buttons. */
export function normalizePlaybackRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  const clamped = Math.min(
    MAX_PLAYBACK_RATE,
    Math.max(MIN_PLAYBACK_RATE, rate),
  );
  const snapped = Math.round(clamped / PLAYBACK_RATE_STEP) * PLAYBACK_RATE_STEP;
  return Math.round(snapped * 100) / 100;
}

/** Big value shown in the speed panel, e.g. "1.00x" or "1.25x". */
export function speedDisplayValue(rate: number): string {
  return `${normalizePlaybackRate(rate).toFixed(2)}x`;
}

/** Compact speed value for the settings row / chip, e.g. "1.5x". */
export function speedChipLabel(rate: number): string {
  return `${Number(normalizePlaybackRate(rate).toFixed(2))}x`;
}

/** Settings row value, matching YouTube ("Normal" at 1x). */
export function speedMenuValue(rate: number): string {
  const normalized = normalizePlaybackRate(rate);
  return normalized === 1 ? "Normal" : `${Number(normalized.toFixed(2))}x`;
}

/* ----------------------------- Caption style ----------------------------- */

export const CAPTION_COLORS = {
  White: "#ffffff",
  Yellow: "#ffff00",
  Green: "#00ff00",
  Cyan: "#00ffff",
  Blue: "#0000ff",
  Magenta: "#ff00ff",
  Red: "#ff0000",
  Black: "#000000",
} as const;

export type CaptionColor = keyof typeof CAPTION_COLORS;

export const CAPTION_FONT_FAMILIES = [
  {
    value: "Proportional Sans-Serif",
    css: "Roboto, Arial, Helvetica, sans-serif",
  },
  {
    value: "Monospace Sans-Serif",
    css: '"Roboto Mono", "Courier New", monospace',
  },
  {
    value: "Proportional Serif",
    css: "'Times New Roman', Times, serif",
  },
  {
    value: "Monospace Serif",
    css: '"Courier New", Courier, monospace',
  },
  { value: "Casual", css: "'Comic Sans MS', cursive" },
  {
    value: "Small Caps",
    css: '"Roboto", Arial, sans-serif',
  },
] as const;

export type CaptionFontFamily = (typeof CAPTION_FONT_FAMILIES)[number]["value"];

export const CAPTION_SIZES = [
  50, 75, 100, 125, 150, 175, 200, 250, 300, 400,
] as const;
export const CAPTION_OPACITIES = [0, 25, 50, 75, 100] as const;
export const CAPTION_EDGE_STYLES = [
  "None",
  "Raised",
  "Depressed",
  "Outline",
  "Drop shadow",
] as const;
export type CaptionEdgeStyle = (typeof CAPTION_EDGE_STYLES)[number];

export type CaptionStyle = {
  fontFamily: CaptionFontFamily;
  fontColor: CaptionColor;
  fontSizePct: number;
  backgroundColor: CaptionColor;
  backgroundOpacityPct: number;
  windowColor: CaptionColor;
  windowOpacityPct: number;
  edgeStyle: CaptionEdgeStyle;
  fontOpacityPct: number;
};

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontFamily: "Proportional Sans-Serif",
  fontColor: "White",
  fontSizePct: 100,
  backgroundColor: "Black",
  backgroundOpacityPct: 75,
  windowColor: "Black",
  windowOpacityPct: 0,
  edgeStyle: "None",
  fontOpacityPct: 100,
};

export type CaptionOptionKey = keyof CaptionStyle;

export type CaptionOptionDef =
  | {
      key: CaptionOptionKey;
      label: string;
      kind: "select";
      options: { value: string; label: string; swatch?: string }[];
    }
  | { key: "reset"; label: "Reset"; kind: "reset" };

const colorOptions = (Object.keys(CAPTION_COLORS) as CaptionColor[]).map(
  (name) => ({ value: name, label: name, swatch: CAPTION_COLORS[name] }),
);
const percentOptions = (values: readonly number[]) =>
  values.map((v) => ({ value: String(v), label: `${v}%` }));

export const CAPTION_OPTION_DEFS: CaptionOptionDef[] = [
  {
    key: "fontFamily",
    label: "Font family",
    kind: "select",
    options: CAPTION_FONT_FAMILIES.map((f) => ({
      value: f.value,
      label: f.value,
    })),
  },
  {
    key: "fontColor",
    label: "Font color",
    kind: "select",
    options: colorOptions,
  },
  {
    key: "fontSizePct",
    label: "Font size",
    kind: "select",
    options: percentOptions(CAPTION_SIZES),
  },
  {
    key: "backgroundColor",
    label: "Background color",
    kind: "select",
    options: colorOptions,
  },
  {
    key: "backgroundOpacityPct",
    label: "Background opacity",
    kind: "select",
    options: percentOptions(CAPTION_OPACITIES),
  },
  {
    key: "windowColor",
    label: "Window color",
    kind: "select",
    options: colorOptions,
  },
  {
    key: "windowOpacityPct",
    label: "Window opacity",
    kind: "select",
    options: percentOptions(CAPTION_OPACITIES),
  },
  {
    key: "edgeStyle",
    label: "Character edge style",
    kind: "select",
    options: CAPTION_EDGE_STYLES.map((value) => ({ value, label: value })),
  },
  {
    key: "fontOpacityPct",
    label: "Font opacity",
    kind: "select",
    options: percentOptions(CAPTION_OPACITIES),
  },
  { key: "reset", label: "Reset", kind: "reset" },
];

export function captionOptionDef(key: CaptionOptionKey): CaptionOptionDef {
  const def = CAPTION_OPTION_DEFS.find(
    (d) => d.kind === "select" && d.key === key,
  );
  if (!def || def.kind !== "select") {
    throw new Error(`unknown caption option: ${key}`);
  }
  return def;
}

export function captionOptionValue(
  style: CaptionStyle,
  key: CaptionOptionKey,
): string {
  const def = captionOptionDef(key);
  if (def.kind !== "select") return "";
  const current = String(style[key]);
  return def.options.find((o) => o.value === current)?.label ?? current;
}

/** Keep stored/unknown caption style values inside the supported lists. */
export function normalizeCaptionStyle(
  input: Partial<CaptionStyle> | null | undefined,
): CaptionStyle {
  const raw = input ?? {};
  const pick = <T extends string>(
    value: unknown,
    allowed: readonly T[],
    fallback: T,
  ): T =>
    typeof value === "string" && (allowed as readonly string[]).includes(value)
      ? (value as T)
      : fallback;
  const pickNum = (
    value: unknown,
    allowed: readonly number[],
    fallback: number,
  ) =>
    typeof value === "number" && allowed.includes(value) ? value : fallback;
  const colors = Object.keys(CAPTION_COLORS) as CaptionColor[];
  return {
    fontFamily: pick(
      raw.fontFamily,
      CAPTION_FONT_FAMILIES.map((f) => f.value),
      DEFAULT_CAPTION_STYLE.fontFamily,
    ),
    fontColor: pick(raw.fontColor, colors, DEFAULT_CAPTION_STYLE.fontColor),
    fontSizePct: pickNum(
      raw.fontSizePct,
      CAPTION_SIZES,
      DEFAULT_CAPTION_STYLE.fontSizePct,
    ),
    backgroundColor: pick(
      raw.backgroundColor,
      colors,
      DEFAULT_CAPTION_STYLE.backgroundColor,
    ),
    backgroundOpacityPct: pickNum(
      raw.backgroundOpacityPct,
      CAPTION_OPACITIES,
      DEFAULT_CAPTION_STYLE.backgroundOpacityPct,
    ),
    windowColor: pick(
      raw.windowColor,
      colors,
      DEFAULT_CAPTION_STYLE.windowColor,
    ),
    windowOpacityPct: pickNum(
      raw.windowOpacityPct,
      CAPTION_OPACITIES,
      DEFAULT_CAPTION_STYLE.windowOpacityPct,
    ),
    edgeStyle: pick(
      raw.edgeStyle,
      CAPTION_EDGE_STYLES,
      DEFAULT_CAPTION_STYLE.edgeStyle,
    ),
    fontOpacityPct: pickNum(
      raw.fontOpacityPct,
      CAPTION_OPACITIES,
      DEFAULT_CAPTION_STYLE.fontOpacityPct,
    ),
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex: string, opacityPct: number): string {
  const [r, g, b] = hexToRgb(hex);
  const a = Math.min(1, Math.max(0, opacityPct / 100));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function edgeShadow(edge: CaptionEdgeStyle): string {
  switch (edge) {
    case "Raised":
      return "0 -1px 1px rgba(0, 0, 0, 0.85), 0 1px 1px rgba(255, 255, 255, 0.35)";
    case "Depressed":
      return "0 1px 1px rgba(0, 0, 0, 0.85), 0 -1px 1px rgba(255, 255, 255, 0.35)";
    case "Outline":
      return "-1px -1px 0 rgba(0, 0, 0, 0.85), 1px -1px 0 rgba(0, 0, 0, 0.85), -1px 1px 0 rgba(0, 0, 0, 0.85), 1px 1px 0 rgba(0, 0, 0, 0.85)";
    case "Drop shadow":
      return "0 2px 3px rgba(0, 0, 0, 0.85)";
    default:
      return "0 1px 2px rgba(0, 0, 0, 0.6)";
  }
}

/** CSS custom properties applied to the caption overlay root. */
export function captionStyleVars(style: CaptionStyle): Record<string, string> {
  const font =
    CAPTION_FONT_FAMILIES.find((f) => f.value === style.fontFamily)?.css ??
    CAPTION_FONT_FAMILIES[0].css;
  return {
    "--ot-cap-color": rgba(
      CAPTION_COLORS[style.fontColor],
      style.fontOpacityPct,
    ),
    "--ot-cap-font": font,
    "--ot-cap-scale": String(style.fontSizePct / 100),
    "--ot-cap-line-bg": rgba(
      CAPTION_COLORS[style.backgroundColor],
      style.backgroundOpacityPct,
    ),
    "--ot-cap-window-bg": rgba(
      CAPTION_COLORS[style.windowColor],
      style.windowOpacityPct,
    ),
    "--ot-cap-shadow": edgeShadow(style.edgeStyle),
  };
}

/* ------------------------------- Sleep timer ------------------------------ */

export type SleepTimerValue =
  | { kind: "off" }
  | { kind: "minutes"; minutes: number; endsAt: number }
  | { kind: "end" };

export const SLEEP_TIMER_MINUTES = [10, 15, 20, 30, 45, 60] as const;

export type SleepTimerOption = {
  value: string;
  label: string;
  minutes?: number;
  endOfVideo?: boolean;
};

/** Rows for the Sleep timer panel, with YouTube's remaining-time suffix. */
export function sleepTimerOptions(
  durationSeconds?: number,
  currentTimeSeconds?: number,
): SleepTimerOption[] {
  const options: SleepTimerOption[] = [
    { value: "off", label: "Off" },
    ...SLEEP_TIMER_MINUTES.map((m) => ({
      value: String(m),
      label: `${m} minutes`,
      minutes: m,
    })),
  ];
  if (
    typeof durationSeconds === "number" &&
    Number.isFinite(durationSeconds) &&
    durationSeconds > 0
  ) {
    const remaining = Math.max(0, durationSeconds - (currentTimeSeconds ?? 0));
    const mins = Math.max(1, Math.ceil(remaining / 60));
    options.push({
      value: "end",
      label: `End of video ${mins} min`,
      endOfVideo: true,
    });
  } else {
    options.push({
      value: "end",
      label: "End of video",
      endOfVideo: true,
    });
  }
  return options;
}

/** Value shown in the settings row for the active sleep timer. */
export function sleepTimerMenuValue(
  timer: SleepTimerValue,
  now = Date.now(),
): string {
  if (timer.kind === "off") return "Off";
  if (timer.kind === "end") return "End of video";
  const remainingMin = Math.max(1, Math.ceil((timer.endsAt - now) / 60000));
  return `${remainingMin} min`;
}

/**
 * Whether the `<video>` element may use native `loop`. Native looping
 * suppresses the `ended` event that "End of video" relies on, so the sleep
 * timer wins over Loop (minutes timers and Loop can coexist).
 */
export function nativeLoopEnabled(
  loopOn: boolean,
  timerKind: SleepTimerValue["kind"],
): boolean {
  return loopOn && timerKind !== "end";
}

/* --------------------------- Native HLS quality --------------------------- */

/**
 * A session-only quality pick for native HLS / browsers with no level API:
 * `"auto"` (ABR with the default cap), `"best"` (uncapped highest rung), or a
 * numeric gateway height to pin via `?height=`. Never written to the account
 * settings or localStorage — the account quality lock is only the baseline.
 */
export type NativeQualityOption = { value: string; label: string };
export type HlsMasterVariant = { width: number; height: number };

/** Parse the RESOLUTION of each video variant in an HLS master playlist. */
export function parseHlsMasterVariants(playlist: string): HlsMasterVariant[] {
  const variants: HlsMasterVariant[] = [];
  for (const line of playlist.split(/\r?\n/)) {
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
    const match = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
    if (!match) continue;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (width > 0 && height > 0) variants.push({ width, height });
  }
  return variants;
}

/** The picture height the gateway filters by (`qualityHeight` = short side). */
function masterVariantHeight(v: HlsMasterVariant): number {
  return Math.min(v.width, v.height);
}

/**
 * Quality rows in ascending rung order so the menu lists them highest-first
 * with "Auto" at the bottom (as YouTube does). Only rungs the master playlist
 * actually offers are listed; when the playlist can't be read, degrade to Auto
 * plus the resolution actually playing instead of guessing rungs.
 */
export function nativeQualityOptions(
  variants: readonly HlsMasterVariant[],
  playing?: HlsMasterVariant | null,
): NativeQualityOption[] {
  const auto: NativeQualityOption = { value: "auto", label: "Auto" };
  const byRung = new Map<number, NativeQualityOption>();
  for (const v of variants) {
    const rung = qualityLabelHeight(v.width, v.height);
    if (rung <= 0 || byRung.has(rung)) continue;
    byRung.set(rung, {
      value: String(masterVariantHeight(v)),
      label: `${rung}p`,
    });
  }
  if (byRung.size > 0) {
    return [
      auto,
      ...[...byRung.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, option]) => option),
      { value: "best", label: "Best available" },
    ];
  }
  if (playing && playing.width > 0 && playing.height > 0) {
    return [
      auto,
      {
        value: String(masterVariantHeight(playing)),
        label: qualityLabel(playing.width, playing.height),
      },
    ];
  }
  return [auto];
}

/**
 * Manifest quality value for the persistent account lock. Independent of the
 * video's offered variants so the source URL (and playback) stays stable as
 * variants/intrinsics arrive. Numeric values are passed as `height=` and the
 * gateway picks that rung or the nearest lower one.
 */
export function nativeQualityBaseline(lock: QualityLock): string {
  const target = qualityLockTarget(lock);
  if (target === null) return "auto";
  return target === "best" ? "best" : String(target);
}

/**
 * Seed the session menu from the persistent account lock, mapped to the
 * offered rung the gateway selects (nearest lower for numeric locks).
 */
export function nativeQualityFromLock(
  lock: QualityLock,
  options: readonly NativeQualityOption[],
): string {
  const target = qualityLockTarget(lock);
  if (target === null) return "auto";
  const heights = options
    .map((o) => ({ value: o.value, height: Number(o.value) }))
    .filter((o) => Number.isInteger(o.height) && o.height > 0)
    .sort((a, b) => a.height - b.height);
  if (target === "best") {
    return options.some((o) => o.value === "best")
      ? "best"
      : (heights.at(-1)?.value ?? "auto");
  }
  // Gateway's `height` picks the nearest lower rung; keep the menu in sync.
  const pick = [...heights].reverse().find((o) => o.height <= target);
  return (pick ?? heights[0])?.value ?? "auto";
}

/** Manifest query params for a session-only quality pick. */
export function nativeQualityParams(
  value: string,
  defaultHeightCap: number | null,
): { height?: string; maxHeight?: string } {
  return value === "auto"
    ? defaultHeightCap === null
      ? {}
      : { maxHeight: String(defaultHeightCap) }
    : { height: value };
}

/** Strip quality filters from a signed master URL without touching its signature. */
export function stripQualityParams(url: string): string {
  const i = url.indexOf("?");
  if (i < 0) return url;
  const base = url.slice(0, i);
  const kept = url
    .slice(i + 1)
    .split("&")
    .filter((entry) => {
      const key = entry.split("=", 1)[0];
      return key !== "height" && key !== "maxHeight";
    });
  return kept.length > 0 ? `${base}?${kept.join("&")}` : base;
}
