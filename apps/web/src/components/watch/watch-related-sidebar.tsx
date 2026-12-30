import { VideoCardCompact } from "@/components/videos/video-card";
import { cn } from "@/lib/utils";
import { watchHref } from "@/lib/yt-routes";
import type { UnifiedVideo } from "@/server/catalog/types";

/** The optional feed fallback's late result, shared by the server sidebar and player. */
export type WatchSidebarFallback = {
  videos: UnifiedVideo[];
  fromFeed: boolean;
};

const RELATED_SKELETON_IDS = [
  "watch-related-1",
  "watch-related-2",
  "watch-related-3",
  "watch-related-4",
  "watch-related-5",
  "watch-related-6",
];

/** Same card placement/size as the watch loading frame while the fallback is pending. */
export function WatchRelatedSkeleton() {
  const bar = "animate-pulse rounded bg-[hsl(var(--muted))]";
  return (
    <div className="space-y-3">
      {RELATED_SKELETON_IDS.map((id) => (
        <div key={id} className="flex gap-3 p-1">
          <div className="aspect-video w-40 shrink-0 animate-pulse rounded-lg bg-[hsl(var(--muted))]" />
          <div className="flex min-w-0 flex-1 flex-col gap-2 py-1">
            <div className={cn(bar, "h-3.5 w-full")} />
            <div className={cn(bar, "h-3 w-2/3")} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The related list (or its empty message), unchanged from the server-rendered watch page. */
export function WatchRelatedCards({
  videos,
}: {
  videos: readonly UnifiedVideo[];
}) {
  return (
    <>
      {videos.length === 0 ? (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          No related videos are available right now. Try again later.
        </p>
      ) : null}
      <ul className="space-y-3">
        {videos.map((video) => (
          <li key={video.videoId}>
            <VideoCardCompact
              href={watchHref(video.videoId)}
              videoId={video.videoId}
              title={video.title}
              channelId={video.channelId}
              channelName={video.channelName}
              channelHref={
                video.channelId
                  ? `/channel/${encodeURIComponent(video.channelId)}`
                  : undefined
              }
              channelAvatarUrl={video.channelAvatarUrl}
              thumbnailUrl={video.thumbnailUrl}
              durationSeconds={video.durationSeconds}
              isLive={video.isLive}
              isUpcoming={video.isUpcoming}
              publishedText={video.publishedText}
              showChannelAvatar={false}
              size="large"
            />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Awaits the single fallback promise under Suspense, after the player shell streams. */
export async function WatchLateSidebar({
  data,
}: {
  data: Promise<WatchSidebarFallback>;
}) {
  const { videos, fromFeed } = await data;
  return (
    <>
      <h2 className="text-lg font-bold tracking-tight">
        {fromFeed
          ? "From your feed"
          : videos.length > 0
            ? "Related"
            : "More to watch"}
      </h2>
      <WatchRelatedCards videos={videos} />
    </>
  );
}
