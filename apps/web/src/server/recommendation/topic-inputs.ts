import { and, count, eq } from "drizzle-orm";
import type { AppDb } from "@/server/db/client";
import { videoTopics, watchHistory } from "@/server/db/schema";

/** A watched video with what is known about it, for topic suggestions. */
export type WatchedVideoTopics = {
  channelId: string;
  channelName: string | null;
  title: string | null;
  watchedAt: number;
  tags: string[];
  category: string | null;
};

/** The user's watched videos that have been looked up (topic-fill.ts), and their history size. */
export function loadWatchedVideoTopics(
  db: AppDb,
  userId: number,
): { videos: WatchedVideoTopics[]; watched: number } {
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
  const videos = rows.map(({ tagsJson, ...r }) => {
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(tagsJson) as unknown;
      if (Array.isArray(parsed)) {
        tags = parsed.filter((t): t is string => typeof t === "string");
      }
    } catch {}
    return { ...r, tags };
  });
  return { videos, watched };
}

/** The titled ones, in the shape the title miner reads. */
export function titledVideos(videos: readonly WatchedVideoTopics[]) {
  return videos.flatMap((v) => (v.title ? [{ ...v, title: v.title }] : []));
}
