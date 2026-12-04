import { and, desc, eq, isNotNull, lt } from "drizzle-orm";
import type { AppDb } from "@/server/db/client";
import { watchHistory } from "@/server/db/schema";
import {
  dailyExploreSeed,
  deterministicUnitInterval,
} from "@/server/recommendation/deterministic-jitter";
import type { ScoredVideo } from "@/server/recommendation/types";

/**
 * "Watch again" picks for users who opt in (`includeWatchedInRecommendations`):
 * videos finished before, mixed back into the Recommended feed. The candidate
 * sources rarely return an old video, and the age filter drops it if they do,
 * so these come straight from history instead.
 */

/** A video finished this recently stays out: it was just watched. */
export const REWATCH_MIN_GAP_SECONDS = 2 * 24 * 60 * 60;
/** One feed slot in this many is a rewatch. */
export const REWATCH_EVERY = 4;
/** Finished videos scanned, newest first. */
const REWATCH_SCAN = 3000;
/** Rewatch picks per pool. */
const REWATCH_MAX = 60;
/** Picks from one channel per pool, so a favourite channel can't take them all. */
const REWATCH_MAX_PER_CHANNEL = 8;
/** Below the strong-pick bar (feed-rotation.ts), so reloads rotate them too. */
const REWATCH_SCORE = 0.5;

/**
 * Finished long-form videos to offer again, best first: channels watched most
 * rank highest, and a daily seed varies which of their videos come up.
 */
export function loadRewatchCandidates(
  db: AppDb,
  userId: number,
  opts: {
    nowSec: number;
    /** Disliked, ignored, collected: never offered again. */
    excludeVideoIds: ReadonlySet<string>;
    blockedChannelIds: ReadonlySet<string>;
  },
): ScoredVideo[] {
  const rows = db
    .select({
      videoId: watchHistory.videoId,
      channelId: watchHistory.channelId,
      videoTitle: watchHistory.videoTitle,
      channelName: watchHistory.channelName,
      videoDurationSeconds: watchHistory.videoDurationSeconds,
    })
    .from(watchHistory)
    .where(
      and(
        eq(watchHistory.userId, userId),
        eq(watchHistory.isDeleted, 0),
        eq(watchHistory.completed, 1),
        eq(watchHistory.isShort, 0),
        isNotNull(watchHistory.videoTitle),
        lt(watchHistory.startedAt, opts.nowSec - REWATCH_MIN_GAP_SECONDS),
      ),
    )
    .orderBy(desc(watchHistory.startedAt))
    .limit(REWATCH_SCAN)
    .all()
    .filter(
      (r) =>
        !opts.excludeVideoIds.has(r.videoId) &&
        !opts.blockedChannelIds.has(r.channelId),
    );
  if (rows.length === 0) return [];

  const perChannel = new Map<string, number>();
  for (const r of rows) {
    perChannel.set(r.channelId, (perChannel.get(r.channelId) ?? 0) + 1);
  }
  const maxCount = Math.max(...perChannel.values());
  const seed = dailyExploreSeed(userId, opts.nowSec);
  const ranked = rows
    .map((r) => ({
      row: r,
      score:
        0.6 *
          (Math.log1p(perChannel.get(r.channelId) ?? 0) /
            Math.log1p(maxCount)) +
        0.4 * deterministicUnitInterval(`${seed}:rewatch:${r.videoId}`),
    }))
    .sort((a, b) => b.score - a.score);

  const taken = new Map<string, number>();
  const out: ScoredVideo[] = [];
  for (const { row } of ranked) {
    if (out.length >= REWATCH_MAX) break;
    const n = taken.get(row.channelId) ?? 0;
    if (n >= REWATCH_MAX_PER_CHANNEL) continue;
    taken.set(row.channelId, n + 1);
    out.push({
      videoId: row.videoId,
      title: row.videoTitle ?? row.videoId,
      channelId: row.channelId,
      channelName: row.channelName ?? undefined,
      durationSeconds:
        row.videoDurationSeconds > 0 ? row.videoDurationSeconds : undefined,
      recommendationReason: { kind: "rewatch" },
      rawScore: REWATCH_SCORE,
      candidateSource: "rewatch",
    });
  }
  return out;
}

/**
 * Puts one rewatch after every `every - 1` fresh picks. Fresh picks keep their
 * order; a video in both lists stays where the fresh ranking put it. Leftover
 * rewatches go at the end unless `appendLeftovers` is off (favourites keep
 * their share that way, see favourites.ts).
 */
export function interleaveRewatches<T extends { videoId: string }>(
  fresh: readonly T[],
  rewatches: readonly T[],
  every = REWATCH_EVERY,
  { appendLeftovers = true }: { appendLeftovers?: boolean } = {},
): T[] {
  const freshIds = new Set(fresh.map((v) => v.videoId));
  const queue = rewatches.filter((v) => !freshIds.has(v.videoId));
  const out: T[] = [];
  let r = 0;
  for (const video of fresh) {
    out.push(video);
    if (out.length % every === every - 1 && r < queue.length) {
      out.push(queue[r++]);
    }
  }
  if (appendLeftovers) while (r < queue.length) out.push(queue[r++]);
  return out;
}
