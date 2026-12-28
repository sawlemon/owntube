import { and, desc, eq, isNull, max } from "drizzle-orm";
import { fetchVideoTopics } from "@/server/catalog";
import type { AppDb } from "@/server/db/client";
import { videoTopics, watchHistory } from "@/server/db/schema";
import { RateLimitExceededError } from "@/server/errors/rate-limit-exceeded";
import { UpstreamUnavailableError } from "@/server/errors/upstream-unavailable";

/**
 * Collects YouTube tags and categories for watched videos, a few per cache
 * warmer cycle, newest watches first. They feed the topic suggestions in the
 * keyword editor (topic-suggestions.ts). Each video costs one gateway video
 * read (cached there), so the pace stays well under what YouTube tolerates.
 */

type FetchTopics = (
  videoId: string,
) => Promise<{ tags: string[]; category?: string; gone?: boolean }>;

const BATCH = 2;
const PAUSE_MS = 600;

/** Watched videos (any user) that have no topics row yet, most recently watched first. */
export function videosMissingTopics(db: AppDb, limit: number): string[] {
  return db
    .select({
      videoId: watchHistory.videoId,
      last: max(watchHistory.startedAt),
    })
    .from(watchHistory)
    .leftJoin(videoTopics, eq(videoTopics.videoId, watchHistory.videoId))
    .where(and(eq(watchHistory.isDeleted, 0), isNull(videoTopics.videoId)))
    .groupBy(watchHistory.videoId)
    .orderBy(desc(max(watchHistory.startedAt)))
    .limit(limit)
    .all()
    .map((r) => r.videoId);
}

export function saveVideoTopics(
  db: AppDb,
  videoId: string,
  topics: { tags: string[]; category?: string },
  now = Math.floor(Date.now() / 1000),
): void {
  const row = {
    tagsJson: JSON.stringify(topics.tags.slice(0, 100)),
    category: topics.category ?? null,
    fetchedAt: now,
  };
  db.insert(videoTopics)
    .values({ videoId, ...row })
    .onConflictDoUpdate({ target: videoTopics.videoId, set: row })
    .run();
}

function isTemporary(error: unknown): boolean {
  return (
    error instanceof UpstreamUnavailableError ||
    error instanceof RateLimitExceededError
  );
}

/** Runs in a row a video may fail "for now" before it is given up as gone. */
const MAX_TEMPORARY_FAILURES = 3;
const temporaryFailures = new Map<string, number>();

/**
 * Fills up to `limit` videos. A video YouTube reports gone gets an empty row
 * so it is not asked for again. Stops at the first sign YouTube is refusing
 * us (the rest wait for the next cycle), unless that video has failed that
 * way several runs in a row: then it is given up too, so it cannot block the
 * videos behind it.
 */
export async function fillVideoTopics(
  db: AppDb,
  limit: number,
  fetchTopics: FetchTopics = (videoId) =>
    fetchVideoTopics(videoId, { priority: "background" }),
  pauseMs = PAUSE_MS,
  failures: Map<string, number> = temporaryFailures,
): Promise<{
  filled: number;
  gone: number;
  stopped: boolean;
  /** Why it stopped: the refusal YouTube (or the gateway) gave. */
  reason?: string;
}> {
  const ids = videosMissingTopics(db, limit);
  let filled = 0;
  let gone = 0;
  for (let i = 0; i < ids.length; i += BATCH) {
    if (i > 0 && pauseMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    const chunk = ids.slice(i, i + BATCH);
    const results = await Promise.allSettled(
      chunk.map((id) => fetchTopics(id)),
    );
    for (const [j, result] of results.entries()) {
      const id = chunk[j];
      if (!id) continue;
      if (result.status === "fulfilled") {
        failures.delete(id);
        saveVideoTopics(db, id, result.value);
        if (result.value.gone) gone += 1;
        else filled += 1;
      } else if (isTemporary(result.reason)) {
        const count = (failures.get(id) ?? 0) + 1;
        if (count < MAX_TEMPORARY_FAILURES) {
          failures.set(id, count);
          const reason =
            result.reason instanceof Error
              ? result.reason.message
              : String(result.reason);
          return { filled, gone, stopped: true, reason };
        }
        failures.delete(id);
        saveVideoTopics(db, id, { tags: [] });
        gone += 1;
      } else {
        saveVideoTopics(db, id, { tags: [] });
        gone += 1;
      }
    }
  }
  return { filled, gone, stopped: false };
}
