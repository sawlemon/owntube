import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(async () => ({ user: { id: "1" } })),
  createTRPCContext: vi.fn(async () => ({ db: {}, userId: 1 })),
  getUserSettings: vi.fn(() => ({
    homeBlocks: [
      {
        id: "subs",
        type: "subscriptions",
        limit: 8,
        rows: 2,
        layout: "cards",
        size: "md",
      },
      {
        id: "explore",
        type: "explore",
        limit: 4,
        rows: 1,
        layout: "row",
        size: "md",
      },
    ],
    trendingRegion: "US",
  })),
  normalizeTrendingRegionStored: vi.fn((region: string) => region),
  createServerSideHelpers: vi.fn(),
  prefetchSettings: vi.fn(async () => {}),
  prefetchSubs: vi.fn(async () => {}),
  prefetchQueue: vi.fn(async () => {}),
  prefetchHistory: vi.fn(async () => {}),
  prefetchContinue: vi.fn(async () => {}),
  prefetchFeed: vi.fn(async () => {}),
  prefetchLive: vi.fn(async () => {}),
  dehydrate: vi.fn(
    (_opts?: {
      shouldDehydrateQuery?: (query: { state: { status: string } }) => boolean;
    }) => ({ mutations: [], queries: [] }),
  ),
  redirect: vi.fn(),
}));

vi.mock("@/server/auth", () => ({ auth: mocks.auth }));
vi.mock("@/server/trpc/context", () => ({
  createTRPCContext: mocks.createTRPCContext,
}));
vi.mock("@/server/settings/profile", () => ({
  getUserSettings: mocks.getUserSettings,
  normalizeTrendingRegionStored: mocks.normalizeTrendingRegionStored,
}));
vi.mock("@/server/trpc/root", () => ({ appRouter: {} }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@trpc/react-query/server", () => ({
  createServerSideHelpers: mocks.createServerSideHelpers,
}));
vi.mock("@/components/home/home-blocks-client", () => ({
  HomeBlocksClient: () => null,
}));
vi.mock("@/components/home/home-mode-switch", () => ({
  HomeModeSwitch: () => null,
}));

import HomePage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSideHelpers.mockReturnValue({
    settings: { get: { prefetch: mocks.prefetchSettings } },
    subscriptions: {
      mergedFeedInfinite: { prefetchInfinite: mocks.prefetchSubs },
    },
    feed: { home: { prefetchInfinite: mocks.prefetchFeed } },
    queue: { listDetailed: { prefetch: mocks.prefetchQueue } },
    history: {
      list: { prefetch: mocks.prefetchHistory },
      continueWatching: { prefetch: mocks.prefetchContinue },
    },
    live: { list: { prefetch: mocks.prefetchLive } },
    dehydrate: mocks.dehydrate,
  });
});

describe("HomePage SSR prefetch", () => {
  it("prefetches local/cache-only shelves but leaves Explore to the client", async () => {
    await HomePage();
    expect(mocks.prefetchSubs).toHaveBeenCalledTimes(1);
    expect(mocks.prefetchLive).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("hydrates only successful prefetches so a cache miss stays client-fetchable", async () => {
    await HomePage();
    expect(mocks.dehydrate).toHaveBeenCalledTimes(1);
    const options = mocks.dehydrate.mock.calls[0]?.[0];
    expect(options?.shouldDehydrateQuery).toBeTypeOf("function");
    expect(
      options?.shouldDehydrateQuery?.({ state: { status: "success" } }),
    ).toBe(true);
    expect(
      options?.shouldDehydrateQuery?.({ state: { status: "error" } }),
    ).toBe(false);
  });
});
