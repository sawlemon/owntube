import { Button } from "@/components/ui/button";
import type { PlaybackDenial } from "@/lib/playback-denial";
import { watchHref, youtubeWatchHref } from "@/lib/yt-routes";

/**
 * Player failure panel. Explicit manifest denials get their own copy so a
 * viewer knows retrying immediately won't help; the manual retry and official
 * YouTube link stay exactly where the watch page already offers them.
 */
export function PlaybackFailure({
  videoId,
  at,
  denial,
  offerYouTubeLink = false,
}: {
  videoId: string;
  at?: number;
  denial?: PlaybackDenial;
  offerYouTubeLink?: boolean;
}) {
  const message =
    denial === "blocked"
      ? "YouTube is refusing OwnTube right now. Try again in a while."
      : denial === "rate-limited"
        ? "YouTube is rate-limiting OwnTube right now. Try again in a while."
        : "OwnTube couldn't load this stream.";
  return (
    <div className="flex aspect-video items-center justify-center bg-black px-3 text-center text-white">
      <div className="space-y-2">
        <output className="block text-sm font-medium">{message}</output>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" asChild>
            {/* Get a fresh signed source only when the viewer asks. */}
            <a
              href={`${offerYouTubeLink ? "" : "/kids"}${watchHref(videoId, { t: at })}`}
            >
              Try again
            </a>
          </Button>
          {offerYouTubeLink ? (
            <Button size="sm" variant="secondary" asChild>
              <a href={youtubeWatchHref(videoId, { t: at })}>
                Watch on YouTube
              </a>
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
