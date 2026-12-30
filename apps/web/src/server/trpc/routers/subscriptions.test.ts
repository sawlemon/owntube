import { createServerSideHelpers } from "@trpc/react-query/server";
import superjson from "superjson";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRssBackoff } from "@/lib/rss-fetch";
import {
  channelTags,
  interactions,
  subscriptions,
  users,
  videoCache,
} from "@/server/db/schema";
import { clearRssInFlight } from "@/server/rss/cache";
import { resetMergedPageMemo } from "@/server/subscriptions/merged-page-cache";
import { appRouter } from "@/server/trpc/root";
import { createTestDb } from "@/test/db";

const CHANNEL_A = `UC${"a".repeat(20)}01`;
const CHANNEL_B = `UC${"b".repeat(20)}02`;
const OLD_VIDEO_ID = "vid00000001";
const NEW_VIDEO_ID = "vid00000002";

function rssXml(videoIds: string[], published: string): string {
  const entries = videoIds
    .map(
      (videoId) => `<entry>
      <yt:videoId>${videoId}</yt:videoId>
      <title>${videoId}</title>
      <published>${published}</published>
      <author><name>Chan</name></author>
    </entry>`,
    )
    .join("");
  return `<?xml version="1.0"?><feed>${entries}</feed>`;
}

function seedUser(db: ReturnType<typeof createTestDb>["db"]) {
  const now = Math.floor(Date.now() / 1000);
  return db
    .insert(users)
    .values({
      email: "subs@example.com",
      passwordHash: "x",
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: users.id })
    .get();
}

function subscribe(
  db: ReturnType<typeof createTestDb>["db"],
  userId: number,
  channelId: string,
) {
  const now = Math.floor(Date.now() / 1000);
  db.insert(subscriptions)
    .values({ userId, channelId, subscribedAt: now })
    .run();
}

function rssPayload(
  channelId: string,
  videos: { videoId: string; publishedAt: number }[],
) {
  return {
    entries: videos.map(({ videoId, publishedAt }) => ({
      videoId,
      title: videoId,
      channelId,
      channelName: "Chan",
      thumbnailUrl: `https://example.invalid/${videoId}.jpg`,
      publishedAt,
      publishedText: new Date(publishedAt * 1000).toISOString(),
      viewCount: 1,
    })),
  };
}

function seedChannelCaches(
  db: ReturnType<typeof createTestDb>["db"],
  channelId: string,
  videos: { videoId: string; publishedAt: number }[],
  ageSec: number,
) {
  const now = Math.floor(Date.now() / 1000);
  db.insert(videoCache)
    .values({
      cacheKey: `rss:v1:${channelId}`,
      source: "youtube",
      kind: "rss",
      payloadJson: JSON.stringify(rssPayload(channelId, videos)),
      fetchedAt: now - ageSec,
      expiresAt: now - ageSec + 24 * 3600,
    })
    .run();
  db.insert(videoCache)
    .values({
      cacheKey: `rss-uulf:v1:${channelId}`,
      source: "youtube",
      kind: "rss",
      payloadJson: JSON.stringify({
        ids: videos.map((v) => v.videoId),
        oldestPublishedAt: Math.min(...videos.map((v) => v.publishedAt)),
        newestPublishedAt: Math.max(...videos.map((v) => v.publishedAt)),
      }),
      fetchedAt: now - ageSec,
      expiresAt: now - ageSec + 24 * 3600,
    })
    .run();
}

function stubCachedOnlyGateway() {
  return vi.fn(
    async () =>
      new Response(JSON.stringify({ error: "not cached" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      }),
  );
}

function isYoutubeFeed(input: unknown): URL | null {
  const url = new URL(String(input));
  return url.hostname === "www.youtube.com" &&
    url.pathname === "/feeds/videos.xml"
    ? url
    : null;
}

function dehydratedQueries(raw: unknown): unknown[] {
  if (!raw || typeof raw !== "object") return [];
  if ("queries" in raw && Array.isArray(raw.queries)) return raw.queries;
  if (
    "json" in raw &&
    raw.json &&
    typeof raw.json === "object" &&
    "queries" in raw.json &&
    Array.isArray(raw.json.queries)
  ) {
    return raw.json.queries;
  }
  return [];
}

describe("subscriptions merged feed cached reads", () => {
  beforeEach(() => {
    clearRssInFlight();
    resetMergedPageMemo();
    resetRssBackoff();
    vi.stubEnv("OWNTUBE_RSS_PACE_MS", "");
    vi.stubEnv("OWNTUBE_RSS_MAX_CONCURRENT", "");
    vi.stubGlobal("fetch", stubCachedOnlyGateway());
  });

  afterEach(() => {
    clearRssInFlight();
    resetMergedPageMemo();
    resetRssBackoff();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("serves stale subscription and long-form rows before deferred upstream resolves, then updates the feed", async () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const user = seedUser(db);
    subscribe(db, user.id, CHANNEL_A);
    // A full page from cached RSS: 24 entries so SSR needs no gateway backfill.
    const cachedVideos = Array.from({ length: 24 }, (_, index) => ({
      videoId:
        index === 0
          ? OLD_VIDEO_ID
          : `vid${String(index + 10).padStart(8, "0")}`,
      publishedAt: now - (index + 1) * 60,
    }));
    seedChannelCaches(db, CHANNEL_A, cachedVideos, 7 * 3600);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const feedCalls: string[] = [];
    const gatewayCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const feedUrl = isYoutubeFeed(input);
        if (feedUrl) {
          feedCalls.push(feedUrl.toString());
          await gate;
          return new Response(
            rssXml([NEW_VIDEO_ID], new Date((now - 3600) * 1000).toISOString()),
            { status: 200 },
          );
        }
        gatewayCalls.push(String(input));
        return new Response(JSON.stringify({ error: "not cached" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    // SSR prefetch context: stale rows answer immediately and revalidate in
    // the background without waiting on the gated upstream.
    const helpers = createServerSideHelpers({
      router: appRouter,
      ctx: { db, userId: user.id, prefetchCacheOnly: true },
      transformer: superjson,
    });
    await helpers.subscriptions.mergedFeedInfinite.prefetchInfinite({
      limit: 24,
      refreshToken: 0,
      includeTags: undefined,
      excludeTags: undefined,
      hideShorts: true,
      hideIgnored: true,
    });
    const queries = dehydratedQueries(helpers.dehydrate());
    const cachedPage = queries.find((q) =>
      JSON.stringify(q).includes("mergedFeedInfinite"),
    );
    expect(cachedPage).toBeDefined();
    expect(JSON.stringify(cachedPage)).toContain(OLD_VIDEO_ID);
    expect(feedCalls.length).toBeGreaterThan(0);
    // No gateway enrichment (duration backfill / channel-page append) on SSR.
    expect(gatewayCalls).toEqual([]);

    release();
    await vi.waitFor(
      () => {
        const rows = db.select().from(videoCache).all();
        expect(rows).toHaveLength(2);
        for (const row of rows) {
          expect(row.payloadJson).toContain(NEW_VIDEO_ID);
        }
      },
      { timeout: 5000 },
    );
    expect(feedCalls).toHaveLength(2);

    resetMergedPageMemo();
    const caller = appRouter.createCaller({ db, userId: user.id });
    const page = await caller.subscriptions.mergedFeedInfinite({
      limit: 24,
      refreshToken: 0,
      hideShorts: true,
      hideIgnored: true,
    });
    expect(page.videos.map((v) => v.videoId)).toEqual([NEW_VIDEO_ID]);
    sqlite.close();
  });

  it("skips a cold subscription during strict SSR prefetch without live I/O or an empty hydrated snapshot", async () => {
    const { db, sqlite } = createTestDb();
    const user = seedUser(db);
    subscribe(db, user.id, CHANNEL_A);
    const fetchMock = vi.fn(() => {
      throw new Error("cache-only prefetch must not fetch");
    });
    vi.stubGlobal("fetch", fetchMock);

    const helpers = createServerSideHelpers({
      router: appRouter,
      ctx: { db, userId: user.id, prefetchCacheOnly: true },
      transformer: superjson,
    });
    await helpers.subscriptions.mergedFeedInfinite.prefetchInfinite({
      limit: 24,
      refreshToken: 0,
      includeTags: undefined,
      excludeTags: undefined,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    // Mirrors HomePage's success-only dehydration: the cold miss is skipped,
    // not hydrated as an empty successful snapshot.
    const queries = dehydratedQueries(
      helpers.dehydrate({
        shouldDehydrateQuery: (query) => query.state.status === "success",
      }),
    );
    expect(queries).toEqual([]);
    const cached = helpers.queryClient
      .getQueryCache()
      .getAll()
      .find((query) =>
        JSON.stringify(query.queryKey).includes("mergedFeedInfinite"),
      );
    expect(cached?.state.status).toBe("error");
    sqlite.close();
  });

  it("resolves a cold channel through live fetch on the normal client path", async () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const user = seedUser(db);
    subscribe(db, user.id, CHANNEL_A);
    const feedCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const feedUrl = isYoutubeFeed(input);
        if (feedUrl) {
          feedCalls.push(feedUrl.toString());
          return new Response(
            rssXml([NEW_VIDEO_ID], new Date((now - 3600) * 1000).toISOString()),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ error: "not cached" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const caller = appRouter.createCaller({ db, userId: user.id });
    const page = await caller.subscriptions.mergedFeedInfinite({
      limit: 24,
      refreshToken: 0,
      hideShorts: true,
      hideIgnored: true,
    });
    expect(page.videos.map((v) => v.videoId)).toEqual([NEW_VIDEO_ID]);
    expect(feedCalls).toHaveLength(2);
    sqlite.close();
  });

  it("does not wait on a missing long-form row during SSR prefetch when RSS is cached", async () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const user = seedUser(db);
    subscribe(db, user.id, CHANNEL_A);
    const videos = Array.from({ length: 8 }, (_, index) => ({
      videoId:
        index === 0
          ? NEW_VIDEO_ID
          : `vid${String(index + 30).padStart(8, "0")}`,
      publishedAt: now - (index + 1) * 60,
    }));
    db.insert(videoCache)
      .values({
        cacheKey: `rss:v1:${CHANNEL_A}`,
        source: "youtube",
        kind: "rss",
        payloadJson: JSON.stringify(rssPayload(CHANNEL_A, videos)),
        fetchedAt: now,
        expiresAt: now + 24 * 3600,
      })
      .run();
    const feedFetches: string[] = [];
    const gatewayCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const feedUrl = isYoutubeFeed(input);
        if (feedUrl) {
          feedFetches.push(feedUrl.toString());
          throw new Error("cache-only prefetch must not fetch feed upstream");
        }
        gatewayCalls.push(String(input));
        return new Response(JSON.stringify({ error: "not cached" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const caller = appRouter.createCaller({
      db,
      userId: user.id,
      prefetchCacheOnly: true,
    });
    const page = await caller.subscriptions.mergedFeedInfinite({
      limit: 8,
      refreshToken: 0,
      hideShorts: true,
      hideIgnored: true,
    });
    expect(page.videos.map((v) => v.videoId)).toEqual(
      videos.map((v) => v.videoId),
    );
    expect(feedFetches).toEqual([]);
    expect(gatewayCalls).toEqual([]);
    sqlite.close();
  });

  it("fails cache-only SSR instead of hydrating a page that needs gateway channel backfill", async () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const user = seedUser(db);
    subscribe(db, user.id, CHANNEL_A);
    seedChannelCaches(
      db,
      CHANNEL_A,
      [{ videoId: NEW_VIDEO_ID, publishedAt: now - 3600 }],
      0,
    );
    const fetchMock = vi.fn(() => {
      throw new Error("cache-only prefetch must not fetch");
    });
    vi.stubGlobal("fetch", fetchMock);

    const caller = appRouter.createCaller({
      db,
      userId: user.id,
      prefetchCacheOnly: true,
    });
    await expect(
      caller.subscriptions.mergedFeedInfinite({
        limit: 24,
        refreshToken: 0,
        hideShorts: true,
        hideIgnored: true,
      }),
    ).rejects.toThrow(/More cached channel rows needed/);
    expect(fetchMock).not.toHaveBeenCalled();
    sqlite.close();
  });

  it("cache-only SSR does not wait on an in-flight live merge for the same page", async () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const user = seedUser(db);
    subscribe(db, user.id, CHANNEL_A);
    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const feedUrl = isYoutubeFeed(input);
        if (feedUrl) {
          markStarted();
          await gate;
          return new Response(
            rssXml([NEW_VIDEO_ID], new Date((now - 3600) * 1000).toISOString()),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ error: "not cached" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const liveCaller = appRouter.createCaller({ db, userId: user.id });
    const livePromise = liveCaller.subscriptions.mergedFeedInfinite({
      limit: 8,
      refreshToken: 0,
      hideShorts: true,
      hideIgnored: true,
    });
    await started;

    const cacheOnlyCaller = appRouter.createCaller({
      db,
      userId: user.id,
      prefetchCacheOnly: true,
    });
    await expect(
      cacheOnlyCaller.subscriptions.mergedFeedInfinite({
        limit: 8,
        refreshToken: 0,
        hideShorts: true,
        hideIgnored: true,
      }),
    ).rejects.toThrow(/RSS not cached/);

    releaseFetch();
    const livePage = await livePromise;
    expect(livePage.videos.map((v) => v.videoId)).toEqual([NEW_VIDEO_ID]);
    sqlite.close();
  });

  it("keeps tag filter, hideIgnored and cursor pagination on cached pages", async () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const user = seedUser(db);
    subscribe(db, user.id, CHANNEL_A);
    subscribe(db, user.id, CHANNEL_B);
    const channelAVideos = Array.from({ length: 10 }, (_, i) => ({
      videoId: `vidA${String(i).padStart(7, "0")}`,
      publishedAt: now - (i + 1) * 3600,
    }));
    const channelBVideos = Array.from({ length: 2 }, (_, i) => ({
      videoId: `vidB${String(i).padStart(7, "0")}`,
      publishedAt: now - (i + 1) * 3600,
    }));
    seedChannelCaches(db, CHANNEL_A, channelAVideos, 0);
    seedChannelCaches(db, CHANNEL_B, channelBVideos, 0);
    db.insert(channelTags)
      .values({
        userId: user.id,
        channelId: CHANNEL_A,
        tag: "music",
        createdAt: now,
      })
      .run();
    const ignoredId = channelAVideos[0]?.videoId ?? "";
    db.insert(interactions)
      .values({
        userId: user.id,
        videoId: ignoredId,
        channelId: CHANNEL_A,
        type: "ignore",
        createdAt: now,
      })
      .run();

    const caller = appRouter.createCaller({ db, userId: user.id });
    const first = await caller.subscriptions.mergedFeedInfinite({
      limit: 8,
      refreshToken: 0,
      includeTags: ["music"],
      hideShorts: true,
      hideIgnored: true,
    });
    expect(first.videos.map((v) => v.videoId)).toEqual(
      channelAVideos.slice(1, 8).map((v) => v.videoId),
    );
    expect(first.videos.some((v) => v.channelId === CHANNEL_B)).toBe(false);
    expect(first.videos.some((v) => v.videoId === ignoredId)).toBe(false);
    expect(first.nextCursor).not.toBeNull();

    const second = await caller.subscriptions.mergedFeedInfinite({
      limit: 8,
      cursor: first.nextCursor,
      refreshToken: 0,
      includeTags: ["music"],
      hideShorts: true,
      hideIgnored: true,
    });
    expect(second.videos.map((v) => v.videoId)).toEqual(
      channelAVideos.slice(8, 10).map((v) => v.videoId),
    );
    expect(second.nextCursor).toBeNull();

    // Manual refresh bumps refreshToken and can show ignored videos again.
    const refreshed = await caller.subscriptions.mergedFeedInfinite({
      limit: 8,
      refreshToken: Date.now(),
      includeTags: ["music"],
      hideShorts: true,
      hideIgnored: false,
    });
    expect(refreshed.videos.map((v) => v.videoId)).toEqual(
      channelAVideos.slice(0, 8).map((v) => v.videoId),
    );
    sqlite.close();
  });
});
