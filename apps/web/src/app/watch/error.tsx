"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { readWatchParams } from "@/lib/youtube-url";
import { youtubeWatchHref } from "@/lib/yt-routes";

/**
 * The watch page failed while rendering. Videos YouTube will not play
 * (removed, age-restricted, upcoming) are shown by the page itself, so what
 * lands here is nearly always YouTube refusing OwnTube for a moment. The
 * error's text is not shown: in production Next.js replaces it with a generic
 * "Server Components render" message, and it would not help anyone anyway.
 */
export default function WatchError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const { videoId, startSeconds } = readWatchParams(params);
  const [retrying, startTransition] = useTransition();

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center gap-4 px-4 py-8 text-center">
      <h1 className="text-2xl font-semibold">
        This video won't play right now
      </h1>
      <p className="text-[hsl(var(--muted-foreground))]">
        OwnTube couldn't load this video. You can try again in a little while.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          type="button"
          disabled={retrying}
          onClick={() => {
            startTransition(() => {
              router.refresh();
              reset();
            });
          }}
        >
          {retrying ? "Trying again…" : "Try again"}
        </Button>
        {videoId ? (
          <Button variant="outline" asChild>
            <a href={youtubeWatchHref(videoId, { t: startSeconds })}>
              Watch on YouTube
            </a>
          </Button>
        ) : null}
        <Button variant="outline" asChild>
          <Link href="/">Home</Link>
        </Button>
      </div>
    </main>
  );
}
