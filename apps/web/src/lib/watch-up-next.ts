import { watchHref } from "@/lib/yt-routes";
import type { UnifiedVideo } from "@/server/catalog/types";

export type WatchUpNext = { href: string; title: string };

/** First visible related/suggested video, already filtered by the watch page. */
export function watchUpNext(
  videos: readonly Pick<UnifiedVideo, "videoId" | "title">[],
): WatchUpNext | null {
  const video = videos[0];
  return video ? { href: watchHref(video.videoId), title: video.title } : null;
}
