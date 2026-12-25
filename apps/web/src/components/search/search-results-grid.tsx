"use client";

import { Fragment, useMemo, useState } from "react";
import {
  SEARCH_GRID_CLASS,
  SearchShortsRowItem,
  type SearchSort,
  SearchVideoItem,
  SHORTS_ROW_AFTER,
  splitShorts,
} from "@/components/search/search-result-rows";
import type { UnifiedVideo } from "@/server/catalog/types";
import { trpc } from "@/trpc/react";

type SearchResultsGridProps = {
  query: string;
  sort: SearchSort;
  /** The first page, rendered on the server. */
  videos: UnifiedVideo[];
  /** YouTube's continuation after the first page, if there is more. */
  continuation: string | null;
};

type Page = { videos: UnifiedVideo[]; shorts: UnifiedVideo[] };

/**
 * Every result in one grid, so pages run on without gaps between them: the
 * first page, then one YouTube page per explicit "Load more" click. There
 * is deliberately no scroll-triggered fetching or prefetch-ahead here:
 * each further page is a fresh upstream search call, and auto-loading them
 * while scrolling burned the shared bot-check budget that playback needs
 * (live 2026-12-25: a search session exhausted player asks). A sort
 * applies within each page: YouTube's order across pages is its own.
 */
export function SearchResultsGrid({
  query,
  sort,
  videos,
  continuation,
}: SearchResultsGridProps) {
  // Pages after the first that the viewer has explicitly asked to see.
  // Fetching happens only on that click (see below), never on scroll.
  const [shown, setShown] = useState(0);
  const results = trpc.search.videos.useInfiniteQuery(
    { q: query },
    {
      enabled: continuation !== null,
      initialCursor: continuation,
      getNextPageParam: (last) => last.continuation ?? undefined,
      staleTime: 10 * 60_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) =>
        error.data?.code !== "TOO_MANY_REQUESTS" && failureCount < 1,
    },
  );
  const fetched = results.data?.pages.length ?? 0;
  const visible = Math.min(shown, fetched);

  const pages = useMemo<Page[]>(() => {
    const seen = new Set<string>();
    const fresh = (list: UnifiedVideo[]) =>
      list.filter((v) => !seen.has(v.videoId) && Boolean(seen.add(v.videoId)));
    return [
      splitShorts(fresh(videos), sort),
      ...(results.data?.pages ?? [])
        .slice(0, visible)
        .map((p) => splitShorts(fresh(p.videos), sort)),
    ];
  }, [videos, results.data?.pages, visible, sort]);

  const { hasNextPage, isFetching, isError } = results;
  const hasMore =
    continuation !== null && (visible < fetched || hasNextPage !== false);
  const waiting = shown > visible; // clicked more than has arrived
  const canShowMore = hasMore && !waiting && !isError;

  // One explicit click = one more page. If the next page is already in
  // hand (a retry landed it), just reveal it; otherwise fetch exactly one.
  // No prefetch-ahead, no scroll trigger: upstream search calls are the
  // scarce resource playback shares.
  const loadMore = () => {
    if (!canShowMore) return;
    if (visible < fetched) {
      setShown(visible + 1);
    } else {
      setShown(visible + 1);
      void results.fetchNextPage();
    }
  };

  return (
    <>
      <ul className={SEARCH_GRID_CLASS}>
        {pages.map((page, i) => (
          // Pages only ever append, so their position is a stable key.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          <Fragment key={i}>
            {page.videos.slice(0, SHORTS_ROW_AFTER).map((v) => (
              <SearchVideoItem key={v.videoId} v={v} />
            ))}
            {page.shorts.length > 0 ? (
              <SearchShortsRowItem shorts={page.shorts} />
            ) : null}
            {page.videos.slice(SHORTS_ROW_AFTER).map((v) => (
              <SearchVideoItem key={v.videoId} v={v} />
            ))}
          </Fragment>
        ))}
      </ul>

      {isError ? (
        <div className="flex flex-col items-center gap-2 text-sm text-[hsl(var(--muted-foreground))]">
          <p>Couldn&apos;t load more results.</p>
          <button
            type="button"
            disabled={isFetching}
            onClick={() =>
              void (results.data ? results.fetchNextPage() : results.refetch())
            }
            className="rounded-md border border-[hsl(var(--border))] px-3 py-1.5 text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] disabled:opacity-50"
          >
            {isFetching ? "Trying again…" : "Try again"}
          </button>
        </div>
      ) : hasMore ? (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            disabled={waiting || isFetching}
            onClick={loadMore}
            className="rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-4 py-2 text-sm font-medium text-[hsl(var(--foreground))] transition hover:bg-[hsl(var(--muted))] disabled:opacity-50"
          >
            {waiting || isFetching ? "Loading more…" : "Load more"}
          </button>
        </div>
      ) : continuation !== null && results.isSuccess ? (
        <p className="text-center text-sm text-[hsl(var(--muted-foreground))]">
          No more results
        </p>
      ) : null}
    </>
  );
}
