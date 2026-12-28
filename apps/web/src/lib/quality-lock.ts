import { z } from "zod";

/**
 * A pinned video resolution. Unlike `defaultPlaybackQuality` (an ABR ceiling
 * and starting point), a lock filters the manifest to one rung so the player
 * cannot adapt below it. Required on iPhone/iPad native HLS, whose player has
 * no level API and therefore no in-player quality menu.
 */
export const qualityLockSchema = z.enum([
  "off",
  "best",
  "1080p",
  "720p",
  "480p",
  "360p",
]);

export type QualityLock = z.infer<typeof qualityLockSchema>;

export const DEFAULT_QUALITY_LOCK: QualityLock = "off";

export const QUALITY_LOCK_SELECT_OPTIONS: {
  value: QualityLock;
  label: string;
}[] = [
  { value: "off", label: "Auto (adaptive)" },
  { value: "best", label: "Best available" },
  { value: "1080p", label: "1080p" },
  { value: "720p", label: "720p" },
  { value: "480p", label: "480p" },
  { value: "360p", label: "360p" },
];

const STORAGE_KEY = "owntube:qualityLock";

export function readQualityLock(): QualityLock {
  if (typeof window === "undefined") return DEFAULT_QUALITY_LOCK;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_QUALITY_LOCK;
    const parsed = qualityLockSchema.safeParse(raw);
    return parsed.success ? parsed.data : DEFAULT_QUALITY_LOCK;
  } catch {
    return DEFAULT_QUALITY_LOCK;
  }
}

export function writeQualityLock(value: QualityLock): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch {
    /* quota / private mode */
  }
}

/** `"best"` locks to the highest rung on offer; a number locks to that height (or nearest lower). */
export function qualityLockTarget(lock: QualityLock): number | "best" | null {
  switch (lock) {
    case "off":
      return null;
    case "best":
      return "best";
    case "1080p":
      return 1080;
    case "720p":
      return 720;
    case "480p":
      return 480;
    case "360p":
      return 360;
  }
}

/**
 * Query parameters for a gateway HLS/DASH manifest URL.
 * - A lock sets `height=best|<number>`: the gateway keeps only that rung.
 * - Without a lock, the default-quality ceiling still caps adaptive HLS via
 *   `maxHeight`, so the existing setting applies on every engine.
 */
export function playbackQualityParams(
  lock: QualityLock,
  defaultHeightCap: number | null,
): { height?: string; maxHeight?: string } {
  if (lock !== "off") {
    const target = qualityLockTarget(lock);
    return target === null
      ? {}
      : { height: target === "best" ? "best" : String(target) };
  }
  return defaultHeightCap === null
    ? {}
    : { maxHeight: String(defaultHeightCap) };
}

/** Append query parameters without destroying the signed URL's existing query. */
export function withQueryParams(
  url: string,
  params: Record<string, string | undefined>,
): string {
  const entries = Object.entries(params).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  if (entries.length === 0) return url;
  const query = entries
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
    )
    .join("&");
  return `${url}${url.includes("?") ? "&" : "?"}${query}`;
}
