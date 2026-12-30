import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { logger } from "@/lib/logger";
import {
  fetchLongFormWindowOutcome,
  type LongFormWindow,
} from "@/lib/long-form-uploads";
import {
  fetchYouTubeRss,
  resetRssBackoff,
  rssBackoffActive,
} from "@/lib/rss-fetch";
import {
  nowUnix,
  readFreshCacheRow,
  readLatestCacheRow,
  registerInFlight,
  writeCache,
} from "@/server/cache/video-cache";
import type { UnifiedVideo } from "@/server/catalog/types";
import type { AppDb } from "@/server/db/client";
import { videoCache, websubPushed } from "@/server/db/schema";
import { isWebSubCovered } from "@/server/websub/health";

/**
 * SQLite-backed cache for youtube.com RSS reads (channel uploads feed and the
 * `UULF…` long-form playlist window). These feeds power the merged
 * subscriptions feed, its published-date patching, Shorts classification, and
 * sidebar recency — before this cache every home-page load re-fetched them
 * live per channel.
 *
 * Read semantics are serve-stale-and-revalidate: interactive requests return
 * the latest cached row immediately (a background single-flight refresh
 * updates it) and only block on the live fetch when a channel has never been
 * cached. The cache warmer refreshes every due subscription/history channel
 * each cycle, so in steady state the interactive path is SQLite-only.
 */

const rssEntrySchema = z.object({
  videoId: z.string(),
  title: z.string(),
  channelId: z.string(),
  channelName: z.string().optional(),
  thumbnailUrl: z.string(),
  publishedAt: z.number().optional(),
  publishedText: z.string().optional(),
  viewCount: z.number().optional(),
});

const rssPayloadSchema = z.object({
  entries: z.array(rssEntrySchema),
  /** True when youtube.com answered 404 (deleted or terminated channel). */
  gone: z.boolean().optional(),
});

const longFormPayloadSchema = z.object({
  ids: z.array(z.string()),
  oldestPublishedAt: z.number().nullable(),
  newestPublishedAt: z.number().nullable(),
  /** True when the live fetch found no usable window (Shorts-only channel, non-canonical id). */
  missing: z.boolean().optional(),
});

export type RssEntry = z.infer<typeof rssEntrySchema> & UnifiedVideo;

/**
 * Polling freshness: a channel whose uploads don't arrive by push. One hour
 * by default (the warm cycle also runs every 15 minutes, so a shorter TTL
 * would re-fetch every channel every cycle). Configurable with
 * `OWNTUBE_RSS_POLL_FRESH_SEC`.
 */
const DEFAULT_RSS_POLL_FRESH_SEC = 60 * 60;

function rssPollFreshSec(): number {
  const raw = process.env.OWNTUBE_RSS_POLL_FRESH_SEC?.trim();
  if (!raw) return DEFAULT_RSS_POLL_FRESH_SEC;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_RSS_POLL_FRESH_SEC;
  }
  return parsed;
}

/**
 * Freshness while WebSub is healthy and the channel is subscribed: its uploads
 * arrive by push and refresh the feed at once, so polling is only the safety
 * net for a dropped notification (see `server/websub/health.ts`).
 */
const RSS_PUSHED_FRESH_SEC = Number(
  process.env.OWNTUBE_RSS_PUSHED_FRESH_SEC ?? 6 * 3600,
);
/**
 * A long-form window can only be outdated by an upload newer than its fetch,
 * which the channel RSS lists: while the RSS shows none it stays usable, up
 * to this age.
 */
const LONG_FORM_MAX_AGE_SEC = 24 * 3600;
/**
 * Freshness of a channel whose feed answered 404: deleted and terminated
 * channels stay that way, so they are asked again a few times a day rather
 * than on every read and warm cycle.
 */
const RSS_GONE_FRESH_SEC = 6 * 3600;
/** Rows live long enough for the longest freshness above; reads decide. */
function rssRowTtlSec(): number {
  return Math.max(
    rssPollFreshSec(),
    RSS_PUSHED_FRESH_SEC,
    RSS_GONE_FRESH_SEC,
    LONG_FORM_MAX_AGE_SEC,
  );
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function rssFreshSec(db: AppDb, channelId: string): number {
  return isWebSubCovered(db, channelId)
    ? RSS_PUSHED_FRESH_SEC
    : rssPollFreshSec();
}

type CacheRow = NonNullable<ReturnType<typeof readFreshCacheRow>>;

/** The channel's uploads RSS row, if fresh by the rule above. */
function readFreshRssRow(db: AppDb, channelId: string): CacheRow | undefined {
  const row = readFreshCacheRow(db, rssCacheKey(channelId));
  if (!row) return undefined;
  const freshSec = isGoneRssRow(row.payloadJson)
    ? RSS_GONE_FRESH_SEC
    : rssFreshSec(db, channelId);
  return nowSec() - row.fetchedAt < freshSec ? row : undefined;
}

/**
 * The long-form window row, if fresh: young enough to count on its own, or
 * younger than a day while the channel's (fresh) RSS lists no upload
 * published after it was fetched.
 */
function readFreshLongFormRow(
  db: AppDb,
  channelId: string,
): CacheRow | undefined {
  const row = readFreshCacheRow(db, longFormCacheKey(channelId));
  if (!row) return undefined;
  const age = nowSec() - row.fetchedAt;
  if (age < rssFreshSec(db, channelId)) return row;
  if (age >= LONG_FORM_MAX_AGE_SEC) return undefined;
  const rss = readFreshRssRow(db, channelId);
  const entries = rss && parseRssRow(rss.payloadJson);
  if (!entries) return undefined;
  const newer = entries.some(
    (e) => typeof e.publishedAt === "number" && e.publishedAt > row.fetchedAt,
  );
  return newer ? undefined : row;
}

/** Whether the channel's uploads RSS is fresh (the warmer skips it then). */
export function isChannelRssFresh(db: AppDb, channelId: string): boolean {
  return readFreshRssRow(db, channelId) !== undefined;
}

/** Whether the channel's long-form window is fresh (see above). */
export function isLongFormWindowFresh(db: AppDb, channelId: string): boolean {
  return readFreshLongFormRow(db, channelId) !== undefined;
}

/**
 * Newest `publishedAt` among the channel's fresh RSS entries, or null when the
 * RSS isn't fresh: callers use it to decide whether something newer exists.
 */
export function freshRssNewestPublishedAt(
  db: AppDb,
  channelId: string,
): number | null {
  const row = readFreshRssRow(db, channelId);
  const entries = row && parseRssRow(row.payloadJson);
  if (!entries) return null;
  let newest = 0;
  for (const e of entries) {
    if (typeof e.publishedAt === "number" && e.publishedAt > newest) {
      newest = e.publishedAt;
    }
  }
  return newest;
}

function rssCacheKey(channelId: string): string {
  return `rss:v1:${channelId}`;
}

function longFormCacheKey(channelId: string): string {
  return `rss-uulf:v1:${channelId}`;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * Live fetch+parse of a channel's uploads RSS. Returns "gone" on a 404 and
 * null on any other failure so a stale row survives.
 */
async function fetchChannelRssLive(
  channelId: string,
): Promise<RssEntry[] | "gone" | null> {
  try {
    const url = new URL("https://www.youtube.com/feeds/videos.xml");
    url.searchParams.set("channel_id", channelId);
    const resp = await fetchYouTubeRss(url.toString());
    if (!resp) return null;
    if (resp.status === 404) return "gone";
    if (!resp.ok) return null;
    const xml = await resp.text();
    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)];
    const out: RssEntry[] = [];
    for (const m of entries) {
      const entry = m[1];
      if (!entry) continue;
      const videoIdRaw = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/i)?.[1];
      const titleRaw = entry.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
      const publishedRaw = entry.match(/<published>([^<]+)<\/published>/i)?.[1];
      const channelNameRaw = entry.match(/<name>([\s\S]*?)<\/name>/i)?.[1];
      const viewsRaw = entry.match(
        /<media:statistics[^>]*\bviews="(\d+)"/i,
      )?.[1];
      if (!videoIdRaw || !titleRaw) continue;
      const videoId = decodeXmlEntities(videoIdRaw.trim());
      const title = decodeXmlEntities(titleRaw.trim());
      const channelName = channelNameRaw
        ? decodeXmlEntities(channelNameRaw.trim())
        : undefined;
      const publishedAtMs = publishedRaw
        ? Date.parse(publishedRaw.trim())
        : Number.NaN;
      const publishedAt = Number.isNaN(publishedAtMs)
        ? undefined
        : Math.floor(publishedAtMs / 1000);
      const viewCount = viewsRaw ? Number.parseInt(viewsRaw, 10) : undefined;
      out.push({
        videoId,
        title,
        channelId,
        channelName,
        thumbnailUrl: thumbnailFor(videoId),
        publishedAt,
        publishedText: publishedRaw?.trim(),
        viewCount: Number.isFinite(viewCount) ? viewCount : undefined,
      });
    }
    return out;
  } catch {
    return null;
  }
}

const inFlightRss = new Map<string, Promise<RssEntry[]>>();
const inFlightLongForm = new Map<string, Promise<LongFormWindow | null>>();

export function clearRssInFlight(): void {
  inFlightRss.clear();
  inFlightLongForm.clear();
  resetRssBackoff();
}

/**
 * How long a WebSub push is held for the live RSS to catch up. Past this it
 * is dropped either way — a video still absent by then was made private,
 * scheduled, or otherwise isn't going to appear.
 */
export const WEBSUB_PUSH_HOLD_SEC = 6 * 3600;

function thumbnailFor(videoId: string): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
}

/**
 * Overlay a channel's pending WebSub pushes (`websub_pushed`) on its RSS
 * entries: pushed uploads the feed doesn't list yet are added, tombstoned
 * videos removed. When `live` is true the entries are a fresh youtube.com read,
 * so pushes it now contains are resolved (deleted); pushes past the hold
 * window go either way.
 */
export function mergeWebSubPushes(
  db: AppDb,
  channelId: string,
  entries: RssEntry[],
  live: boolean,
): RssEntry[] {
  const rows = db
    .select()
    .from(websubPushed)
    .where(eq(websubPushed.channelId, channelId))
    .all();
  if (rows.length === 0) return entries;

  const listed = new Set(entries.map((e) => e.videoId));
  const expiredBefore = nowUnix() - WEBSUB_PUSH_HOLD_SEC;
  const done: string[] = [];
  const added: RssEntry[] = [];
  const tombstoned = new Set<string>();
  for (const row of rows) {
    if (row.receivedAt < expiredBefore) {
      done.push(row.videoId);
    } else if (row.deleted) {
      tombstoned.add(row.videoId);
    } else if (listed.has(row.videoId)) {
      if (live) done.push(row.videoId);
    } else {
      added.push({
        videoId: row.videoId,
        title: row.title ?? "",
        channelId,
        channelName: row.channelName ?? undefined,
        thumbnailUrl: thumbnailFor(row.videoId),
        publishedAt: row.publishedAt ?? undefined,
      });
    }
  }
  if (done.length > 0) {
    db.delete(websubPushed).where(inArray(websubPushed.videoId, done)).run();
  }
  if (added.length === 0 && tombstoned.size === 0) return entries;
  return [...added, ...entries]
    .filter((e) => !tombstoned.has(e.videoId))
    .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
}

/**
 * Every uploads RSS entry cached for these channels, fresh or stale, without
 * fetching anything (library search reads what OwnTube already has).
 */
export function cachedRssEntries(
  db: AppDb,
  channelIds: readonly string[],
): RssEntry[] {
  const keys = [...new Set(channelIds)].map(rssCacheKey);
  const out: RssEntry[] = [];
  for (let i = 0; i < keys.length; i += 500) {
    const rows = db
      .select({ payloadJson: videoCache.payloadJson })
      .from(videoCache)
      .where(inArray(videoCache.cacheKey, keys.slice(i, i + 500)))
      .all();
    for (const row of rows) out.push(...(parseRssRow(row.payloadJson) ?? []));
  }
  return out;
}

function parseRssRow(payloadJson: string): RssEntry[] | null {
  const parsed = rssPayloadSchema.safeParse(JSON.parse(payloadJson));
  return parsed.success ? parsed.data.entries : null;
}

function isGoneRssRow(payloadJson: string): boolean {
  const parsed = rssPayloadSchema.safeParse(JSON.parse(payloadJson));
  return parsed.success && parsed.data.gone === true;
}

/**
 * Force a live refresh of a channel's uploads RSS into the cache. Returns the
 * fresh entries; keeps (and returns) the previous row on fetch failure so
 * upstream flakiness never erases data. Used by the warmer and as the
 * revalidation task behind cached reads. Pending WebSub pushes are overlaid
 * either way (see `mergeWebSubPushes`).
 */
export async function refreshChannelRss(
  db: AppDb,
  channelId: string,
): Promise<RssEntry[]> {
  const key = rssCacheKey(channelId);
  const inFlight = inFlightRss.get(key);
  if (inFlight) return inFlight;
  const task = (async () => {
    const row = readLatestCacheRow(db, key);
    const stale = (row && parseRssRow(row.payloadJson)) ?? [];
    if (rssBackoffActive())
      return mergeWebSubPushes(db, channelId, stale, false);
    const live = await fetchChannelRssLive(channelId);
    if (Array.isArray(live)) {
      const entries = mergeWebSubPushes(db, channelId, live, true);
      writeCache(db, key, "youtube", { entries }, "rss", {
        ttlSec: rssRowTtlSec(),
      });
      return entries;
    }
    if (live === "gone") {
      // Keep what we had, but count the row fresh for RSS_GONE_FRESH_SEC.
      logger.info("rss_cache.channel_gone", { channelId });
      const entries = mergeWebSubPushes(db, channelId, stale, false);
      writeCache(db, key, "youtube", { entries, gone: true }, "rss", {
        ttlSec: rssRowTtlSec(),
      });
      return entries;
    }
    if (rssBackoffActive())
      return mergeWebSubPushes(db, channelId, stale, false);
    logger.warn("rss_cache.refresh_failed", { channelId });
    const entries = mergeWebSubPushes(db, channelId, stale, false);
    // Keep the stale row's age (so it still revalidates) unless a push changed it.
    if (entries !== stale) {
      writeCache(db, key, "youtube", { entries }, "rss", {
        ttlSec: rssRowTtlSec(),
      });
    }
    return entries;
  })();
  registerInFlight(inFlightRss, key, task);
  return task;
}

export type CachedRssEntries = {
  entries: RssEntry[];
  /** True when the row is still fresh by the poll/WebSub rules. */
  fresh: boolean;
};

/**
 * The channel's cached uploads RSS entries (fresh, or any earlier row), without
 * fetching upstream. `null` means no usable cached row exists (never cached or
 * unparseable).
 */
export function readCachedChannelRssEntries(
  db: AppDb,
  channelId: string,
): CachedRssEntries | null {
  const fresh = readFreshRssRow(db, channelId);
  if (fresh) {
    const entries = parseRssRow(fresh.payloadJson);
    if (entries) return { entries, fresh: true };
  }
  const latest = readLatestCacheRow(db, rssCacheKey(channelId));
  if (!latest) return null;
  const entries = parseRssRow(latest.payloadJson);
  return entries ? { entries, fresh: false } : null;
}

/**
 * Channel uploads RSS entries, SQLite-first: fresh row → return; any stale
 * row → return immediately and revalidate in the background (paced queue and
 * backoff stay in `refreshChannelRss`); no usable cached row (never-seen or
 * unparseable) → block on the live fetch, which falls back to the old row if
 * upstream fails.
 */
export async function getChannelRssEntries(
  db: AppDb,
  channelId: string,
): Promise<RssEntry[]> {
  const cached = readCachedChannelRssEntries(db, channelId);
  if (cached?.fresh) return cached.entries;
  const task = refreshChannelRss(db, channelId);
  if (cached) return cached.entries;
  return task;
}

/** Newest published-at (unix seconds) in the channel's cached RSS, 0 when unknown. */
export async function getChannelRssNewestPublishedAt(
  db: AppDb,
  channelId: string,
): Promise<number> {
  const entries = await getChannelRssEntries(db, channelId);
  let newest = 0;
  for (const e of entries) {
    if (typeof e.publishedAt === "number" && e.publishedAt > newest) {
      newest = e.publishedAt;
    }
  }
  return newest;
}

function parseLongFormRow(payloadJson: string): LongFormWindow | null {
  const parsed = longFormPayloadSchema.safeParse(JSON.parse(payloadJson));
  if (!parsed.success || parsed.data.missing) return null;
  return {
    ids: new Set(parsed.data.ids),
    oldestPublishedAt: parsed.data.oldestPublishedAt,
    newestPublishedAt: parsed.data.newestPublishedAt,
  };
}

/**
 * Force a live refresh of a channel's long-form (`UULF…`) window into the
 * cache. Only a definitive empty/404 answer is cached as `missing` so
 * Shorts-only channels don't get refetched on every read; a timeout,
 * 429/503, backoff or other error preserves the previous cached window (and
 * its age, so it is retried later).
 */
export async function refreshLongFormWindow(
  db: AppDb,
  channelId: string,
): Promise<LongFormWindow | null> {
  const key = longFormCacheKey(channelId);
  const inFlight = inFlightLongForm.get(key);
  if (inFlight) return inFlight;
  const task = (async () => {
    const previousRow = readLatestCacheRow(db, key);
    const previous = previousRow
      ? parseLongFormRow(previousRow.payloadJson)
      : null;
    if (rssBackoffActive()) return previous;
    const outcome = await fetchLongFormWindowOutcome(channelId);
    if (outcome.kind === "failed") return previous;
    if (outcome.kind === "missing") {
      if (rssBackoffActive()) return previous;
      writeCache(
        db,
        key,
        "youtube",
        {
          ids: [],
          oldestPublishedAt: null,
          newestPublishedAt: null,
          missing: true,
        },
        "rss",
        { ttlSec: rssRowTtlSec() },
      );
      return null;
    }
    const live = outcome.window;
    writeCache(
      db,
      key,
      "youtube",
      {
        ids: [...live.ids],
        oldestPublishedAt: live.oldestPublishedAt,
        newestPublishedAt: live.newestPublishedAt,
      },
      "rss",
      { ttlSec: rssRowTtlSec() },
    );
    return live;
  })();
  registerInFlight(inFlightLongForm, key, task);
  return task;
}

export type CachedLongFormWindow = {
  /** `null` is a cached negative ("missing" playlist) answer. */
  window: LongFormWindow | null;
  /** True when the row is still fresh by the poll/WebSub/long-form rules. */
  fresh: boolean;
};

/**
 * The channel's cached long-form window (fresh, or any earlier row), without
 * fetching upstream. `null` means no usable cached row exists.
 */
export function readCachedLongFormWindow(
  db: AppDb,
  channelId: string,
): CachedLongFormWindow | null {
  const fresh = readFreshLongFormRow(db, channelId);
  if (fresh) {
    return { window: parseLongFormRow(fresh.payloadJson), fresh: true };
  }
  const latest = readLatestCacheRow(db, longFormCacheKey(channelId));
  if (!latest) return null;
  return { window: parseLongFormRow(latest.payloadJson), fresh: false };
}

/** One channel's long-form window, serve-stale-and-revalidate (see module doc). */
export async function getLongFormWindow(
  db: AppDb,
  channelId: string,
): Promise<LongFormWindow | null> {
  const cached = readCachedLongFormWindow(db, channelId);
  if (cached?.fresh) return cached.window;
  const task = refreshLongFormWindow(db, channelId);
  if (cached) return cached.window;
  return task;
}

export type GetLongFormWindowsOptions = {
  /**
   * Strictly cache-only (SSR prefetch): never wait on live RSS reads. Cached
   * rows (fresh or stale) answer immediately and stale useful rows revalidate
   * in the background; a channel with no cached row is omitted so the
   * caller's existing Shorts heuristic fallback applies.
   */
  cacheOnly?: boolean;
};

/**
 * Cached long-form windows for distinct channels. Same result contract as
 * `fetchLongFormWindows`: channels without a usable window are absent.
 */
export async function getLongFormWindows(
  db: AppDb,
  channelIds: readonly (string | undefined)[],
  opts: GetLongFormWindowsOptions = {},
): Promise<Map<string, LongFormWindow>> {
  const unique = [
    ...new Set(
      channelIds.filter(
        (c): c is string => typeof c === "string" && c.length > 0,
      ),
    ),
  ];
  const out = new Map<string, LongFormWindow>();
  const results = await Promise.all(
    unique.map(async (c) => {
      if (!opts.cacheOnly) {
        return [c, await getLongFormWindow(db, c)] as const;
      }
      const cached = readCachedLongFormWindow(db, c);
      if (!cached) return [c, null] as const;
      if (!cached.fresh) void refreshLongFormWindow(db, c);
      return [c, cached.window] as const;
    }),
  );
  for (const [c, window] of results) {
    if (window) out.set(c, window);
  }
  return out;
}
