import { and, asc, eq } from "drizzle-orm";
import type { AppDb } from "@/server/db/client";
import { playSessions } from "@/server/db/schema";
import { SITTING_GAP_MS } from "@/server/recommendation/favourites";
import { getUserSettings } from "@/server/settings/profile";

/**
 * How much of Home is favourites, by mode (the switch beside the search bar):
 *
 *   explore   none: only new videos
 *   comfort   three in four: the videos on repeat, during a hyperfixation
 *   auto      follows the recent rewatch rate, so a run of rewatching fills
 *             Home with favourites and clicking new things gives it back
 *
 * Measured on the owner's YouTube history: on a typical day 19% of plays were
 * rewatches, but from 7% (exploring) to 42% and more (fixating), and a heavy
 * day made the next one twice as likely to be heavy (44% against 23%), in
 * runs of two to four days. Hence a share that moves with the last day.
 */

export const HOME_MODES = ["auto", "comfort", "explore"] as const;
export type HomeMode = (typeof HOME_MODES)[number];

export const COMFORT_SHARE = 0.75;
export const AUTO_MIN_SHARE = 0.05;
export const AUTO_MAX_SHARE = 0.6;
/** The overall rate weighs like this many recent sittings (few recent ones = near it). */
const PRIOR_WEIGHT = 4;
/** Recent: sittings in the last three days, at most the last twelve. */
const RECENT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const RECENT_MAX = 12;
/** When there is no history at all: the owner's measured overall rate. */
const DEFAULT_PRIOR = 0.21;

export type Sitting = { startMs: number; repeat: boolean };

/** Each sitting with whether its video had an earlier one. Rows sorted by start. */
export function sittingsWithRepeats(
  rows: readonly { videoId: string; startedAtMs: number }[],
): Sitting[] {
  const last = new Map<string, number>();
  const out: Sitting[] = [];
  for (const r of rows) {
    const prev = last.get(r.videoId);
    last.set(r.videoId, r.startedAtMs);
    // A replay within the same visit belongs to that sitting.
    if (prev !== undefined && r.startedAtMs - prev <= SITTING_GAP_MS) continue;
    out.push({ startMs: r.startedAtMs, repeat: prev !== undefined });
  }
  return out;
}

/**
 * The Auto share: the rewatch rate of the latest sittings, pulled towards the
 * overall rate when there are few of them, kept between 5% and 60%.
 */
export function autoShareFromSittings(
  sittings: readonly Sitting[],
  nowMs: number,
): number {
  const prior =
    sittings.length > 0
      ? sittings.filter((s) => s.repeat).length / sittings.length
      : DEFAULT_PRIOR;
  const recent = sittings
    .filter((s) => nowMs - s.startMs <= RECENT_WINDOW_MS && s.startMs <= nowMs)
    .slice(-RECENT_MAX);
  const repeats = recent.filter((s) => s.repeat).length;
  const share =
    (repeats + prior * PRIOR_WEIGHT) / (recent.length + PRIOR_WEIGHT);
  return Math.min(AUTO_MAX_SHARE, Math.max(AUTO_MIN_SHARE, share));
}

/** The favourites' share of Home for a mode. */
export function shareForMode(mode: HomeMode, autoShare: number): number {
  if (mode === "explore") return 0;
  if (mode === "comfort") return COMFORT_SHARE;
  return autoShare;
}

const AUTO_CACHE_MS = 60_000;
const autoCache = new Map<number, { share: number; at: number }>();

/** The user's Auto share now (cached a minute; a play changes it slowly). */
export function currentAutoShare(db: AppDb, userId: number): number {
  const now = Date.now();
  const hit = autoCache.get(userId);
  if (hit && now - hit.at < AUTO_CACHE_MS) return hit.share;
  const rows = db
    .select({
      videoId: playSessions.videoId,
      startedAtMs: playSessions.startedAtMs,
    })
    .from(playSessions)
    .where(and(eq(playSessions.userId, userId), eq(playSessions.isShort, 0)))
    .orderBy(asc(playSessions.startedAtMs))
    .all();
  const share = autoShareFromSittings(sittingsWithRepeats(rows), now);
  autoCache.set(userId, { share, at: now });
  return share;
}

/**
 * The mode and favourites' share in effect for a user: favourites need
 * rewatches on and "Favourites on Home" on; otherwise none of this applies.
 */
export function homeModeState(db: AppDb, userId: number) {
  const settings = getUserSettings(db, userId);
  const enabled =
    settings.includeWatchedInRecommendations && settings.smartFavourites;
  const mode = settings.homeMode;
  const autoShare = currentAutoShare(db, userId);
  return {
    enabled,
    mode,
    autoShare,
    share: enabled ? shareForMode(mode, autoShare) : 0,
  };
}

/** One share per page visit, so scrolling never reshuffles under the user. */
const viewShares = new Map<string, number>();
const MAX_VIEW_SHARES = 500;

export function shareForView(
  userId: number,
  view: string | undefined,
  mode: HomeMode,
  share: number,
): number {
  if (!view || mode !== "auto") return share;
  const key = `${userId}:${view}`;
  const kept = viewShares.get(key);
  if (kept !== undefined) return kept;
  if (viewShares.size >= MAX_VIEW_SHARES) {
    const oldest = viewShares.keys().next().value;
    if (oldest !== undefined) viewShares.delete(oldest);
  }
  viewShares.set(key, share);
  return share;
}
