"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { readWatchParams } from "@/lib/youtube-url";
import { youtubeWatchHref } from "@/lib/yt-routes";

/**
 * The wall's first pause: a bot-check refusal holds for about two minutes.
 * Auto-retry inside it, sparingly — each retry is one player ask through
 * the gateway's own gates, and a viewer who clicked gets in as soon as the
 * wall lifts instead of staring at a dead page (and hammering refresh,
 * which costs draws). Give up after a few minutes: past that, a manual
 * retry (or YouTube directly) is the honest answer.
 */
const AUTO_RETRY_MS = 20_000;
const AUTO_RETRY_BUDGET_MS = 3 * 60_000;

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
  const [autoRetrying, setAutoRetrying] = useState(false);
  const startedAtRef = useRef(Date.now());

  useEffect(() => {
    console.error(error);
  }, [error]);

  const retry = useCallback(() => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  }, [router, reset]);

  // Ride out a bot-check wall instead of dead-ending: retry on a timer
  // until the budget runs out. A fresh error (each failed retry re-renders
  // this boundary) restarts the countdown within the budget.
  // biome-ignore lint/correctness/useExhaustiveDependencies: error is the retrigger, not read inside
  useEffect(() => {
    if (Date.now() - startedAtRef.current >= AUTO_RETRY_BUDGET_MS) {
      setAutoRetrying(false);
      return;
    }
    setAutoRetrying(true);
    const t = setTimeout(retry, AUTO_RETRY_MS);
    return () => clearTimeout(t);
  }, [error, retry]);

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center gap-4 px-4 py-8 text-center">
      <h1 className="text-2xl font-semibold">
        This video won't play right now
      </h1>
      <p className="text-[hsl(var(--muted-foreground))]">
        OwnTube couldn't load this video.{" "}
        {autoRetrying
          ? "Retrying automatically — YouTube is checking OwnTube for bots right now, which clears in a minute or two."
          : "You can try again in a little while."}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          type="button"
          disabled={retrying || autoRetrying}
          onClick={retry}
        >
          {retrying || autoRetrying ? "Trying again…" : "Try again"}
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
