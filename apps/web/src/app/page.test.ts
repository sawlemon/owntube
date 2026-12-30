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
      {
        id: "recommended",
        type: "recommended",
        limit: 12,
        rows: 2,
        layout: "cards",
        size: "md",
      },
      {
        id: "queue",
        type: "queue",
        limit: 4,
        rows: 4,
        layout: "list",
        size: "md",
      },
      {
        id: "history",
        type: "history",
        limit: 4,
        rows: 4,
        layout: "list",
        size: "md",
      },
      {
        id: "continue",
        type: "continue",
        limit: 8,
        rows: 1,
        layout: "row",
        size: "md",
      },
    ],
    trendingRegion: "US",
  })),
  normalizeTrendingRegionStored: vi.fn((region: string) => region),
  createServerSideHelpers: vi.fn(),
  createCaller: vi.fn(async () => ({
    subscriptions: { list: vi.fn(async () => [{ channelId: "UCtest" }]) },
  })),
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
vi.mock("@/server/trpc/caller", () => ({ createCaller: mocks.createCaller }));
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
vi.mock("@/components/layout/page-header", () => ({
  PageHeader: () => null,
}));
vi.mock("@/components/subscriptions/subscriptions-tabs", () => ({
  SubscriptionsTabs: () => null,
}));

import HomePage from "./page";
import SubscriptionsPage from "./subscriptions/page";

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
  it("prefetches only cache-only shelves, leaving live/enrichment shelves to the client", async () => {
    await HomePage();
    expect(mocks.prefetchSubs).toHaveBeenCalledTimes(1);
    expect(mocks.prefetchFeed).toHaveBeenCalledTimes(1);
    expect(mocks.prefetchLive).not.toHaveBeenCalled();
    expect(mocks.prefetchQueue).not.toHaveBeenCalled();
    expect(mocks.prefetchHistory).not.toHaveBeenCalled();
    expect(mocks.prefetchContinue).not.toHaveBeenCalled();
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

  it("SubscriptionsPage skips cold-prefetch errors when hydrating", async () => {
    await SubscriptionsPage();
    expect(mocks.prefetchSubs).toHaveBeenCalledTimes(1);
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
