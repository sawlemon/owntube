/**
 * The one place the insights page picks its colours.
 *
 * Mid-tone hues (Tailwind's 500 and 600 steps) so a bar or a legend dot reads
 * against both the light and the dark card, in the default and the terminal
 * theme. Text never uses them: labels keep the theme's foreground colours.
 */

export const PALETTE = {
  songs: "#8b5cf6", // violet
  other: "#d97706", // amber
  /** Heavy rewatching days and streaks. */
  heavy: "#f43f5e", // rose
  /** Counts of sittings and minutes: the same hue as the heatmap. */
  volume: "#0d9488", // teal
  /** Sittings of videos watched before. */
  repeat: "#3b82f6", // blue
  /** Sittings of videos new to you, and anything without a name of its own. */
  neutral: "#94a3b8", // slate
} as const;

/** Home modes, the same colour wherever a mode shows. */
const MODES: Record<string, string> = {
  auto: "#65a30d", // lime
  comfort: "#f97316", // orange
  explore: "#c026d3", // fuchsia
  off: "#64748b", // slate
};

/**
 * The AI summary's mood: hyperfixation is the Comfort hue and exploring the
 * Explore hue, so the chip matches the Home mode colours; mixed is neutral.
 */
export function moodColour(mood: string): string {
  if (mood === "hyperfixation") return MODES.comfort ?? PALETTE.neutral;
  if (mood === "exploring") return MODES.explore ?? PALETTE.neutral;
  return PALETTE.neutral;
}

const DEVICES: Record<string, string> = {
  phone: "#0891b2", // cyan
  tablet: "#6366f1", // indigo
  desktop: "#db2777", // pink
};

/** For the sources (an open set), and any device or mode not named above. */
const OTHERS = [
  "#0ea5e9",
  "#a855f7",
  "#84cc16",
  "#ec4899",
  "#14b8a6",
  "#eab308",
  "#f43f5e",
  "#64748b",
] as const;

/** A stable colour for a key: the same key always gets the same hue. */
function pick(key: string): string {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return OTHERS[h % OTHERS.length] ?? PALETTE.neutral;
}

export const modeColour = (key: string) => MODES[key] ?? pick(key);
export const deviceColour = (key: string) => DEVICES[key] ?? pick(key);

/** The nth colour of an open set (sources): no two of the first eight alike. */
export const categoricalColour = (index: number) =>
  OTHERS[index % OTHERS.length] ?? PALETTE.neutral;

/** The heatmap ramp: one hue, five steps from faint to strong. */
const RAMP_ALPHA = [0.18, 0.38, 0.58, 0.78, 1] as const;
export const RAMP_STEPS = RAMP_ALPHA.length;

/** Which step (1..5) a count falls in, relative to the busiest cell; 0 for none. */
export function rampStep(n: number, max: number): number {
  if (n <= 0 || max <= 0) return 0;
  // Square root so a few big cells don't wash everything else out.
  return Math.min(
    RAMP_STEPS,
    Math.max(1, Math.ceil(Math.sqrt(n / max) * RAMP_STEPS)),
  );
}

/** Teal at a ramp step (1..5). */
export function rampColour(step: number): string {
  const a = RAMP_ALPHA[Math.max(1, Math.min(RAMP_STEPS, step)) - 1] ?? 1;
  return `rgb(13 148 136 / ${a})`;
}
