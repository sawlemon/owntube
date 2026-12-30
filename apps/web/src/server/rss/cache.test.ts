import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscriptions, users, videoCache } from "@/server/db/schema";
import {
  clearRssInFlight,
  getChannelRssEntries,
  getLongFormWindow,
  getLongFormWindows,
  isChannelRssFresh,
  isLongFormWindowFresh,
  refreshChannelRss,
  refreshLongFormWindow,
} from "@/server/rss/cache";
import {
  clearWebSubHealthMemo,
  recordWebSubHealth,
} from "@/server/websub/health";
import { createTestDb } from "@/test/db";

const CHANNEL = "UCabcdefghijklmnopqrstuv";

function longFormRow(db: ReturnType<typeof createTestDb>["db"]) {
  return db
    .select()
    .from(videoCache)
    .all()
    .find((r) => r.cacheKey.includes("uulf"));
}

function rssXml(videoId: string, published: string): string {
  return `<?xml version="1.0"?><feed>
    <entry>
      <yt:videoId>${videoId}</yt:videoId>
      <title>Video ${videoId}</title>
      <published>${published}</published>
      <author><name>Chan</name></author>
    </entry>
  </feed>`;
}

function stubFetchXml(bodies: string[]): ReturnType<typeof vi.fn> {
  let call = 0;
  const fn = vi.fn(async () => {
    const body = bodies[Math.min(call, bodies.length - 1)];
    call++;
    return new Response(body, { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("rss cache", () => {
  beforeEach(() => {
    clearRssInFlight();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("blocks on the live fetch only for a never-seen channel, then reads SQLite", async () => {
    const { db, sqlite } = createTestDb();
    const fetchFn = stubFetchXml([
      rssXml("vid00000001", "2026-07-01T00:00:00Z"),
    ]);

    const first = await getChannelRssEntries(db, CHANNEL);
    expect(first).toHaveLength(1);
    expect(first[0]?.videoId).toBe("vid00000001");
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const second = await getChannelRssEntries(db, CHANNEL);
    expect(second).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(1); // fresh row: no live fetch
    sqlite.close();
  });

  it("serves a stale row immediately and revalidates in the background", async () => {
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshChannelRss(db, CHANNEL);

    // Expire the row.
    db.update(videoCache).set({ expiresAt: 1 }).run();
    clearRssInFlight();
    const fetchFn = stubFetchXml([
      rssXml("vid00000002", "2026-07-02T00:00:00Z"),
    ]);

    const served = await getChannelRssEntries(db, CHANNEL);
    expect(served[0]?.videoId).toBe("vid00000001"); // stale answer, no blocking
    expect(fetchFn).toHaveBeenCalledTimes(1); // background revalidation started

    await vi.waitFor(async () => {
      clearRssInFlight();
      const after = await getChannelRssEntries(db, CHANNEL);
      expect(after[0]?.videoId).toBe("vid00000002"); // refreshed row landed
    });
    sqlite.close();
  });

  it("serves a months-old row before the live refresh resolves, then refreshes it", async () => {
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshChannelRss(db, CHANNEL);

    db.update(videoCache).set({ expiresAt: 1, fetchedAt: 1 }).run();
    clearRssInFlight();
    let release!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchFn = vi.fn(() => gate);
    vi.stubGlobal("fetch", fetchFn);

    const served = await getChannelRssEntries(db, CHANNEL);
    expect(served[0]?.videoId).toBe("vid00000001");
    expect(fetchFn).toHaveBeenCalledTimes(1);

    release(
      new Response(rssXml("vid00000002", "2026-07-02T00:00:00Z"), {
        status: 200,
      }),
    );
    await vi.waitFor(async () => {
      const after = await getChannelRssEntries(db, CHANNEL);
      expect(after[0]?.videoId).toBe("vid00000002");
    });
    sqlite.close();
  });

  it("serves a months-old long-form window before the live refresh resolves, then refreshes it", async () => {
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshLongFormWindow(db, CHANNEL);

    db.update(videoCache).set({ expiresAt: 1, fetchedAt: 1 }).run();
    clearRssInFlight();
    let release!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchFn = vi.fn(() => gate);
    vi.stubGlobal("fetch", fetchFn);

    const served = await getLongFormWindow(db, CHANNEL);
    expect(served?.ids.has("vid00000001")).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    release(
      new Response(rssXml("vid00000002", "2026-07-02T00:00:00Z"), {
        status: 200,
      }),
    );
    await vi.waitFor(async () => {
      const after = await getLongFormWindow(db, CHANNEL);
      expect(after?.ids.has("vid00000002")).toBe(true);
    });
    sqlite.close();
  });

  it("strict cache-only reads omit a cold long-form channel without live I/O", async () => {
    const { db, sqlite } = createTestDb();
    const OTHER = "UCzzzzzzzzzzzzzzzzzzzzzz";
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshLongFormWindow(db, CHANNEL);
    clearRssInFlight();
    const fetchFn = vi.fn(() => {
      throw new Error("cache-only read must not fetch");
    });
    vi.stubGlobal("fetch", fetchFn);

    const windows = await getLongFormWindows(db, [CHANNEL, OTHER], {
      cacheOnly: true,
    });
    expect(windows.get(CHANNEL)?.ids.has("vid00000001")).toBe(true);
    expect(windows.has(OTHER)).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
    sqlite.close();
  });

  it("keeps the previous row when the live refresh fails", async () => {
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshChannelRss(db, CHANNEL);
    clearRssInFlight();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 500 })),
    );
    const entries = await refreshChannelRss(db, CHANNEL);
    expect(entries[0]?.videoId).toBe("vid00000001");
    sqlite.close();
  });

  it("backs off after a 503 so the feed endpoint is not hammered", async () => {
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshChannelRss(db, CHANNEL);
    clearRssInFlight();
    const fetchFn = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchFn);
    const first = await refreshChannelRss(db, CHANNEL);
    expect(first[0]?.videoId).toBe("vid00000001");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const second = await refreshChannelRss(db, CHANNEL);
    expect(second[0]?.videoId).toBe("vid00000001");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    sqlite.close();
  });

  it("keeps the cached long-form window when RSS backs off on a 503", async () => {
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    const first = await refreshLongFormWindow(db, CHANNEL);
    expect(first?.ids.has("vid00000001")).toBe(true);
    const beforeRow = longFormRow(db);
    clearRssInFlight();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 503 })),
    );
    const second = await refreshLongFormWindow(db, CHANNEL);
    expect(second?.ids.has("vid00000001")).toBe(true);
    expect(await getLongFormWindow(db, CHANNEL)).toMatchObject({
      oldestPublishedAt: first?.oldestPublishedAt,
      newestPublishedAt: first?.newestPublishedAt,
    });
    const afterRow = longFormRow(db);
    expect(afterRow?.fetchedAt).toBe(beforeRow?.fetchedAt);
    expect(afterRow?.payloadJson).toBe(beforeRow?.payloadJson);
    expect(afterRow?.payloadJson).not.toContain('"missing":true');
    sqlite.close();
  });

  it("preserves the cached long-form window on a 429 or timeout", async () => {
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    const first = await refreshLongFormWindow(db, CHANNEL);
    expect(first?.ids.has("vid00000001")).toBe(true);
    const beforeRow = longFormRow(db);
    clearRssInFlight();

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(null, {
            status: 429,
            headers: { "retry-after": "120" },
          }),
      ),
    );
    const after429 = await refreshLongFormWindow(db, CHANNEL);
    expect(after429?.ids.has("vid00000001")).toBe(true);
    expect(longFormRow(db)?.payloadJson).toBe(beforeRow?.payloadJson);
    clearRssInFlight();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        // The timeout aborts the request, which rejects the fetch.
        throw new DOMException("The operation timed out.", "TimeoutError");
      }),
    );
    const afterTimeout = await refreshLongFormWindow(db, CHANNEL);
    expect(afterTimeout?.ids.has("vid00000001")).toBe(true);
    expect(longFormRow(db)?.payloadJson).toBe(beforeRow?.payloadJson);
    sqlite.close();
  });

  it("caches missing only on a definitive empty 200 or 404", async () => {
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshLongFormWindow(db, CHANNEL);
    clearRssInFlight();

    const emptyFetch = stubFetchXml(['<?xml version="1.0"?><feed></feed>']);
    expect(await refreshLongFormWindow(db, CHANNEL)).toBeNull();
    expect(emptyFetch).toHaveBeenCalledTimes(1);
    expect(longFormRow(db)?.payloadJson).toContain('"missing":true');
    // Cached as missing: a repeat read does not refetch.
    expect(await getLongFormWindow(db, CHANNEL)).toBeNull();
    expect(emptyFetch).toHaveBeenCalledTimes(1);
    clearRssInFlight();

    stubFetchXml([rssXml("vid00000002", "2026-07-02T00:00:00Z")]);
    expect(
      (await refreshLongFormWindow(db, CHANNEL))?.ids.has("vid00000002"),
    ).toBe(true);
    clearRssInFlight();
    const notFoundFetch = vi.fn(
      async () => new Response(null, { status: 404 }),
    );
    vi.stubGlobal("fetch", notFoundFetch);
    expect(await refreshLongFormWindow(db, CHANNEL)).toBeNull();
    expect(notFoundFetch).toHaveBeenCalledTimes(1);
    expect(longFormRow(db)?.payloadJson).toContain('"missing":true');
    sqlite.close();
  });

  it("caches a 404 (deleted channel) for hours instead of refetching each read", async () => {
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshChannelRss(db, CHANNEL);
    clearRssInFlight();

    const fetchFn = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchFn);
    const entries = await refreshChannelRss(db, CHANNEL);
    expect(entries[0]?.videoId).toBe("vid00000001"); // previous row kept
    clearRssInFlight();

    // Two hours on, a polled feed would be stale; a gone one is not.
    const twoHoursAgo = Math.floor(Date.now() / 1000) - 2 * 3600;
    db.update(videoCache).set({ fetchedAt: twoHoursAgo }).run();
    expect(isChannelRssFresh(db, CHANNEL)).toBe(true);
    await getChannelRssEntries(db, CHANNEL);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const sevenHoursAgo = twoHoursAgo - 5 * 3600;
    db.update(videoCache).set({ fetchedAt: sevenHoursAgo }).run();
    expect(isChannelRssFresh(db, CHANNEL)).toBe(false); // asked again later
    sqlite.close();
  });

  it("caches an absent long-form window instead of refetching each read", async () => {
    const { db, sqlite } = createTestDb();
    const fetchFn = stubFetchXml(['<?xml version="1.0"?><feed></feed>']);

    expect(await getLongFormWindow(db, CHANNEL)).toBeNull();
    expect(await getLongFormWindow(db, CHANNEL)).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1); // "missing" marker cached
    sqlite.close();
  });

  it("shares one upstream fetch across concurrent readers", async () => {
    const { db, sqlite } = createTestDb();
    const fetchFn = stubFetchXml([
      rssXml("vid00000001", "2026-07-01T00:00:00Z"),
    ]);

    const [a, b, c] = await Promise.all([
      getChannelRssEntries(db, CHANNEL),
      getChannelRssEntries(db, CHANNEL),
      getChannelRssEntries(db, CHANNEL),
    ]);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    sqlite.close();
  });
});

describe("rss freshness", () => {
  beforeEach(() => {
    clearRssInFlight();
    clearWebSubHealthMemo();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function age(db: ReturnType<typeof createTestDb>["db"], seconds: number) {
    const now = Math.floor(Date.now() / 1000);
    db.update(videoCache)
      .set({ fetchedAt: now - seconds })
      .run();
    clearWebSubHealthMemo();
  }

  function subscribe(db: ReturnType<typeof createTestDb>["db"]) {
    const t = Math.floor(Date.now() / 1000);
    const user = db
      .insert(users)
      .values({ email: "a@b.c", passwordHash: "x", createdAt: t, updatedAt: t })
      .returning()
      .get();
    db.insert(subscriptions)
      .values({ userId: user.id, channelId: CHANNEL, subscribedAt: t })
      .run();
  }

  it("polls an unsubscribed channel every 60 minutes by default", async () => {
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshChannelRss(db, CHANNEL);
    age(db, 15 * 60);
    expect(isChannelRssFresh(db, CHANNEL)).toBe(true);
    age(db, 59 * 60);
    expect(isChannelRssFresh(db, CHANNEL)).toBe(true);
    age(db, 61 * 60);
    expect(isChannelRssFresh(db, CHANNEL)).toBe(false);
    sqlite.close();
  });

  it("honours OWNTUBE_RSS_POLL_FRESH_SEC for polled channels", async () => {
    vi.stubEnv("OWNTUBE_RSS_POLL_FRESH_SEC", String(2 * 3600));
    const { db, sqlite } = createTestDb();
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshChannelRss(db, CHANNEL);
    age(db, 90 * 60);
    expect(isChannelRssFresh(db, CHANNEL)).toBe(true);
    age(db, 2 * 3600 + 60);
    expect(isChannelRssFresh(db, CHANNEL)).toBe(false);
    sqlite.close();
  });

  it("keeps a subscribed channel fresh for hours while WebSub is healthy", async () => {
    const { db, sqlite } = createTestDb();
    subscribe(db);
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshChannelRss(db, CHANNEL);
    recordWebSubHealth(db, { wanted: 1, active: 1, failing: 0 });

    age(db, 2 * 3600);
    expect(isChannelRssFresh(db, CHANNEL)).toBe(true);
    const fetchFn = stubFetchXml([
      rssXml("vid00000002", "2026-07-02T00:00:00Z"),
    ]);
    const entries = await getChannelRssEntries(db, CHANNEL);
    expect(entries[0]?.videoId).toBe("vid00000001");
    expect(fetchFn).not.toHaveBeenCalled();

    age(db, 7 * 3600);
    expect(isChannelRssFresh(db, CHANNEL)).toBe(false);
    sqlite.close();
  });

  it("falls back to polling when WebSub stops syncing", async () => {
    const { db, sqlite } = createTestDb();
    subscribe(db);
    stubFetchXml([rssXml("vid00000001", "2026-07-01T00:00:00Z")]);
    await refreshChannelRss(db, CHANNEL);
    const longAgo = Math.floor(Date.now() / 1000) - 3600;
    recordWebSubHealth(db, { wanted: 1, active: 1, failing: 0 }, longAgo);
    age(db, 2 * 3600);
    expect(isChannelRssFresh(db, CHANNEL)).toBe(false);
    sqlite.close();
  });

  it("keeps a long-form window until the RSS lists a newer upload", async () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const older = new Date((now - 3 * 3600) * 1000).toISOString();
    stubFetchXml([rssXml("vid00000001", older)]);
    await refreshLongFormWindow(db, CHANNEL);
    await refreshChannelRss(db, CHANNEL);
    // Window 2 h old, RSS just fetched and listing nothing newer than it.
    const window = db
      .select()
      .from(videoCache)
      .all()
      .find((r) => r.cacheKey.includes("uulf"));
    if (!window) throw new Error("no long-form window row");
    db.update(videoCache)
      .set({ fetchedAt: now - 2 * 3600 })
      .where(eq(videoCache.cacheKey, window.cacheKey))
      .run();
    expect(isLongFormWindowFresh(db, CHANNEL)).toBe(true);

    // The RSS now lists an upload from an hour ago: newer than the window.
    clearRssInFlight();
    stubFetchXml([
      rssXml("vid00000002", new Date((now - 3600) * 1000).toISOString()),
    ]);
    await refreshChannelRss(db, CHANNEL);
    expect(isLongFormWindowFresh(db, CHANNEL)).toBe(false);
    sqlite.close();
  });
});
