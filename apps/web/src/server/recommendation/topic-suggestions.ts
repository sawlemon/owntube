import { and, count, eq } from "drizzle-orm";
import { logger } from "@/lib/logger";
import type { AppDb } from "@/server/db/client";
import {
  userTopicSuggestions,
  videoTopics,
  watchHistory,
} from "@/server/db/schema";
import { suggestKeywords } from "@/server/recommendation/keyword-suggestions";
import {
  type DistilledTopic,
  distillTopics,
  type LlmConfig,
  llmConfigFromEnv,
} from "@/server/recommendation/llm-topics";
import {
  type CategoryCount,
  countTags,
  localTagTopics,
} from "@/server/recommendation/tag-topics";
import { getUserSettings } from "@/server/settings/profile";

/**
 * Interest topics for the keyword editor, built from the YouTube tags and
 * categories of what the user watched (topic-fill.ts collects them). With a
 * topic model configured the counted tags are distilled by it; without one,
 * or when it fails, the counted tags themselves are the topics.
 */

export type TopicSuggestions = {
  source: "llm" | "local";
  topics: DistilledTopic[];
  categories: CategoryCount[];
  /**
   * Watched videos looked up so far, the ones of them with tags, and watched
   * videos in all.
   */
  coverage: { lookedUp: number; withTags: number; watched: number };
  createdAt: number;
};

/** A stored result is reused for this long unless the basis grew. */
const MAX_AGE_SEC = 24 * 60 * 60;
/** Rebuild once this share more videos have tags than the stored result saw. */
const GROWTH_TO_REBUILD = 0.1;
const MAX_CATEGORIES = 8;

const inFlight = new Map<number, Promise<TopicSuggestions>>();

function readStored(db: AppDb, userId: number): TopicSuggestions | null {
  const row = db
    .select()
    .from(userTopicSuggestions)
    .where(eq(userTopicSuggestions.userId, userId))
    .get();
  if (!row) return null;
  try {
    return JSON.parse(row.payloadJson) as TopicSuggestions;
  } catch {
    return null;
  }
}

function isFresh(
  stored: TopicSuggestions,
  lookedUp: number,
  now: number,
): boolean {
  if (now - stored.createdAt > MAX_AGE_SEC) return false;
  return lookedUp <= stored.coverage.lookedUp * (1 + GROWTH_TO_REBUILD) + 5;
}

function countLookedUp(db: AppDb, userId: number): number {
  return (
    db
      .select({ n: count() })
      .from(watchHistory)
      .innerJoin(videoTopics, eq(videoTopics.videoId, watchHistory.videoId))
      .where(
        and(eq(watchHistory.userId, userId), eq(watchHistory.isDeleted, 0)),
      )
      .get()?.n ?? 0
  );
}

async function build(
  db: AppDb,
  userId: number,
  now: number,
  llm: LlmConfig | null,
  fetchImpl: typeof fetch,
): Promise<TopicSuggestions> {
  const rows = db
    .select({
      channelId: watchHistory.channelId,
      channelName: watchHistory.channelName,
      title: watchHistory.videoTitle,
      watchedAt: watchHistory.startedAt,
      tagsJson: videoTopics.tagsJson,
      category: videoTopics.category,
    })
    .from(watchHistory)
    .innerJoin(videoTopics, eq(videoTopics.videoId, watchHistory.videoId))
    .where(and(eq(watchHistory.userId, userId), eq(watchHistory.isDeleted, 0)))
    .all();
  const watched =
    db
      .select({ n: count() })
      .from(watchHistory)
      .where(
        and(eq(watchHistory.userId, userId), eq(watchHistory.isDeleted, 0)),
      )
      .get()?.n ?? 0;
  const videos = rows.map((r) => {
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(r.tagsJson) as unknown;
      if (Array.isArray(parsed))
        tags = parsed.filter((t) => typeof t === "string");
    } catch {}
    return { ...r, tags };
  });
  const withTags = videos.filter((v) => v.tags.length > 0).length;
  const counted = countTags(videos, now);
  const existingKeywords = getUserSettings(db, userId).tasteKeywords ?? [];
  const have = new Set(existingKeywords.map((k) => k.toLowerCase()));
  const local = localTagTopics(
    counted.tags.filter((t) => !have.has(t.tag)),
  ).map((t) => ({ topic: t.tag, videos: t.videos }));

  let source: TopicSuggestions["source"] = "local";
  let topics: DistilledTopic[] = local;
  if (llm && counted.tags.length > 0) {
    const titleTerms = suggestKeywords(
      videos.flatMap((v) => (v.title ? [{ ...v, title: v.title }] : [])),
      { now, exclude: existingKeywords },
    ).map((s) => s.keyword);
    try {
      const distilled = await distillTopics(
        {
          tags: counted.tags,
          categories: counted.categories,
          titleTerms,
          existingKeywords,
        },
        llm,
        fetchImpl,
      );
      if (distilled.length > 0) {
        source = "llm";
        topics = distilled;
      }
    } catch (error) {
      logger.warn("topics.distill_failed", {
        userId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    source,
    topics,
    categories: counted.categories
      .filter((c) => !have.has(c.category.toLowerCase()))
      .slice(0, MAX_CATEGORIES),
    coverage: { lookedUp: videos.length, withTags, watched },
    createdAt: now,
  };
}

/**
 * The user's topic suggestions: the stored ones while still current, else a
 * fresh build (one at a time per user), stored for next time.
 */
export async function getTopicSuggestions(
  db: AppDb,
  userId: number,
  opts: {
    refresh?: boolean;
    now?: number;
    llm?: LlmConfig | null;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<TopicSuggestions> {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const stored = readStored(db, userId);
  if (
    stored &&
    !opts.refresh &&
    isFresh(stored, countLookedUp(db, userId), now)
  ) {
    return stored;
  }
  const running = inFlight.get(userId);
  if (running) return running;
  const task = build(
    db,
    userId,
    now,
    opts.llm === undefined ? llmConfigFromEnv() : opts.llm,
    opts.fetchImpl ?? fetch,
  )
    .then((result) => {
      const row = {
        source: result.source,
        payloadJson: JSON.stringify(result),
        basisVideos: result.coverage.lookedUp,
        createdAt: result.createdAt,
      };
      db.insert(userTopicSuggestions)
        .values({ userId, ...row })
        .onConflictDoUpdate({ target: userTopicSuggestions.userId, set: row })
        .run();
      return result;
    })
    .finally(() => inFlight.delete(userId));
  inFlight.set(userId, task);
  return task;
}
