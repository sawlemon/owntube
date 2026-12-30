import { randomUUID } from "node:crypto";
import { HydrationBoundary } from "@tanstack/react-query";
import { createServerSideHelpers } from "@trpc/react-query/server";
import { redirect } from "next/navigation";
import superjson from "superjson";
import { HomeBlocksClient } from "@/components/home/home-blocks-client";
import { HomeModeSwitch } from "@/components/home/home-mode-switch";
import {
  blockFeedFilter,
  blockFetchCount,
  DEFAULT_HOME_BLOCKS,
  type HomeBlock,
  homeBlockOption,
  isScrollRow,
} from "@/lib/home-blocks";
import { auth } from "@/server/auth";
import {
  getUserSettings,
  normalizeTrendingRegionStored,
} from "@/server/settings/profile";
import { createTRPCContext } from "@/server/trpc/context";
import { appRouter } from "@/server/trpc/root";

type Helpers = ReturnType<typeof createServerSideHelpers<typeof appRouter>>;

/**
 * Prefetch a block's first page with the *exact* input its client query uses
 * (shared derivation helpers keep the keys in sync), so react-query hydrates it
 * and the block paints without a skeleton. Only DB reads and cache-only
 * queries are prefetched: a cold subscription cache misses the prefetch (so
 * the client query still runs), and live-only blocks such as Explore fall
 * through to their client fetch instead of holding every shelf behind
 * upstream I/O. Unknown types fall through as before (no regression).
 */
function prefetchBlock(
  helpers: Helpers,
  block: HomeBlock,
  region: string,
  view: string,
): Promise<unknown> {
  switch (block.type) {
    case "subscriptions":
    case "favorites":
    case "tag": {
      return helpers.subscriptions.mergedFeedInfinite.prefetchInfinite({
        limit: Math.min(48, Math.max(8, blockFetchCount(block) * 2)),
        ...blockFeedFilter(block),
        hideShorts: homeBlockOption(block, "hideShorts"),
        hideIgnored: homeBlockOption(block, "hideIgnored"),
      });
    }
    case "queue":
      return helpers.queue.listDetailed.prefetch();
    case "history":
      return helpers.history.list.prefetch({
        page: 1,
        pageSize: Math.min(24, blockFetchCount(block)),
        hideWatched: homeBlockOption(block, "hideCompleted"),
      });
    case "continue":
      return helpers.history.continueWatching.prefetch({
        limit: isScrollRow(block) ? 48 : Math.min(48, blockFetchCount(block)),
      });
    case "recommended":
      return helpers.feed.home.prefetchInfinite({
        region,
        pageSize: Math.min(48, Math.max(12, blockFetchCount(block))),
        view,
      });
    // Explore reads YouTube's live list from the gateway; it loads in its own
    // client query instead of delaying the whole home SSR behind live I/O.
    default:
      return Promise.resolve();
  }
}

export default async function HomePage() {
  const session = await auth();
  // The modular home is built from personal library sections — signed-out
  // visitors land on the recommendation feed instead.
  if (!session?.user?.id) {
    redirect("/recommended");
  }

  // cache-only: the SSR prefetch must never block on the reco engine/upstream;
  // a cold home-feed miss just falls back to the client fetch.
  const ctx = { ...(await createTRPCContext()), prefetchCacheOnly: true };
  const helpers = createServerSideHelpers({
    router: appRouter,
    ctx,
    transformer: superjson,
  });

  // Resolve the block config + region server-side so the first client render
  // (and the queries it fires) match the prefetched/hydrated data.
  const settings =
    ctx.userId != null ? getUserSettings(ctx.db, ctx.userId) : null;
  const blocks: HomeBlock[] = settings?.homeBlocks ?? DEFAULT_HOME_BLOCKS;
  const region = normalizeTrendingRegionStored(
    settings?.trendingRegion ?? "US",
  );

  // A new recommendation view per load, so Home leads with fresh picks.
  const feedView = randomUUID();
  await Promise.allSettled([
    helpers.settings.get.prefetch(),
    ...blocks.map((b) => prefetchBlock(helpers, b, region, feedView)),
  ]);

  // Only successful prefetches hydrate; a skipped/failed block (e.g. a cold
  // subscription cache) stays unhydrated so its client query loads it normally.
  const dehydratedState = helpers.dehydrate({
    shouldDehydrateQuery: (query) => query.state.status === "success",
  });

  return (
    <main className="ot-page">
      <HydrationBoundary state={dehydratedState}>
        {/* Below md the topbar has no room: the mode switch leads the page. */}
        <HomeModeSwitch labels className="mb-4 md:hidden" />
        <HomeBlocksClient initialBlocks={blocks} feedView={feedView} />
      </HydrationBoundary>
    </main>
  );
}
