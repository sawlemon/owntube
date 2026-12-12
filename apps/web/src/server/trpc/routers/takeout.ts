import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  looksLikeYoutubeChannelId,
  normalizeYoutubeChannelId,
} from "@/lib/youtube-channel-id";
import type { AppDb } from "@/server/db/client";
import { playSessions, subscriptions, watchHistory } from "@/server/db/schema";
import { importTakeoutPlays } from "@/server/play-sessions/store";
import { clearRecommendationCachesForUser } from "@/server/recommendation/engine";
import { protectedProcedure, router } from "@/server/trpc/init";

const takeoutInputSchema = z.object({
  payloadJson: z.string().min(2),
  replaceExisting: z.boolean().default(false),
  /**
   * The importer's IANA time zone (the browser's). Takeout's HTML writes
   * dates in the account's zone with an abbreviation that can be ambiguous
   * (CST, IST, BST); those, and unknown ones, are read in this zone.
   */
  timeZone: z.string().max(64).optional(),
});
const takeoutSubscriptionsInputSchema = z.object({
  payloadCsv: z.string().min(2),
  replaceExisting: z.boolean().default(false),
});

function nowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

const DEFAULT_IMPORTED_FULL_WATCH_SECONDS = 15 * 60;

function inferImportedFullWatchSeconds(db: AppDb, userId: number): number {
  const avgDuration = db
    .select({
      avg: sql<number>`cast(avg(${watchHistory.durationWatched}) as integer)`,
    })
    .from(watchHistory)
    .where(
      and(
        eq(watchHistory.userId, userId),
        eq(watchHistory.isDeleted, 0),
        gt(watchHistory.durationWatched, 0),
      ),
    )
    .all()[0]?.avg;

  if (!avgDuration || !Number.isFinite(avgDuration)) {
    return DEFAULT_IMPORTED_FULL_WATCH_SECONDS;
  }
  return Math.max(60, Math.min(3 * 3600, Math.floor(avgDuration)));
}

function parseVideoId(url: string): string | null {
  const direct = url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (direct?.[1]) return direct[1];
  const shorts = url.match(/\/shorts\/([a-zA-Z0-9_-]{11})/);
  if (shorts?.[1]) return shorts[1];
  const ytu = url.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
  if (ytu?.[1]) return ytu[1];
  return null;
}

function parseChannelId(subtitles: unknown): string | null {
  if (!Array.isArray(subtitles)) return null;
  const first = subtitles[0];
  if (!first || typeof first !== "object") return null;
  const u = (first as { url?: unknown }).url;
  if (typeof u !== "string") return null;
  const m = u.match(/\/channel\/([^/?#]+)/);
  return m?.[1] ?? null;
}

function parseChannelName(subtitles: unknown): string | null {
  if (!Array.isArray(subtitles)) return null;
  const name = (subtitles[0] as { name?: unknown } | undefined)?.name;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

/** "Watched <title>" (or the French export's verb) → "<title>". */
const WATCHED_PREFIX = /^(?:Watched|Vous avez regardé)\s+/;

/**
 * The video's title from a Takeout entry, or null when Takeout has none (a
 * removed video is listed as "Watched https://www.youtube.com/watch?v=…").
 */
export function parseTakeoutTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const title = raw.replace(WATCHED_PREFIX, "").trim();
  if (!title || /youtube\.com\/watch|youtu\.be\//.test(title)) return null;
  return title;
}

function stripHtml(text: string): string {
  return text
    .replaceAll("&nbsp;", " ")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Offsets, in minutes, for the zone abbreviations Takeout writes. */
const ZONE_OFFSETS: Record<string, number> = {
  utc: 0,
  gmt: 0,
  wet: 0,
  west: 60,
  cet: 60,
  cest: 120,
  eet: 120,
  eest: 180,
  msk: 180,
  sgt: 480,
  hkt: 480,
  jst: 540,
  kst: 540,
  aest: 600,
  aedt: 660,
  nzst: 720,
  nzdt: 780,
  est: -300,
  edt: -240,
  cdt: -300,
  mst: -420,
  mdt: -360,
  pst: -480,
  pdt: -420,
  brt: -180,
};

/**
 * A Takeout HTML date ("Jan 1, 2026, 10:00:00 AM CET", "1 janv. 2026,
 * 10:00:00 CET") in unix seconds, or null. Deterministic: the same text
 * always gives the same time (an unknown zone reads as UTC), so a re-import
 * finds the plays it already added.
 */
/** Minutes the zone is ahead of UTC at that instant, or null if unknown. */
function zoneOffsetMinutes(timeZone: string, utcMs: number): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(utcMs);
    const get = (t: string) =>
      Number(parts.find((p) => p.type === t)?.value ?? Number.NaN);
    const asUtc = Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour"),
      get("minute"),
      get("second"),
    );
    return Number.isFinite(asUtc) ? Math.round((asUtc - utcMs) / 60_000) : null;
  } catch {
    return null;
  }
}

export function parseTakeoutDate(
  raw: string,
  timeZone?: string,
): number | null {
  // Takeout's own formats first: the engine's Date.parse guesses at zone
  // abbreviations (it reads CST as US Central) and ignores the importer's.
  const normalized = raw
    .toLowerCase()
    .replace(/[\u00a0\u202f]/g, " ")
    .replaceAll(",", " ")
    .replaceAll(".", " ")
    .replace(/\s+/g, " ")
    .trim();
  const dayFirst = normalized.match(
    /(\d{1,2}) ([a-zéû]+) (\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))?(?: ?([ap]m))?(?: ([a-z]{2,5}))?/,
  );
  const monthFirst = normalized.match(
    /([a-zéû]+) (\d{1,2}) (\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))?(?: ?([ap]m))?(?: ([a-z]{2,5}))?/,
  );
  const m = dayFirst ?? monthFirst;
  if (!m) {
    const direct = Date.parse(raw);
    return Number.isFinite(direct) ? Math.floor(direct / 1000) : null;
  }
  const [dayText, monthText] = dayFirst ? [m[1], m[2]] : [m[2], m[1]];

  const monthMap: Record<string, number> = {
    jan: 0,
    janv: 0,
    january: 0,
    fev: 1,
    fevr: 1,
    fevrier: 1,
    feb: 1,
    february: 1,
    mar: 2,
    mars: 2,
    march: 2,
    avr: 3,
    avril: 3,
    apr: 3,
    april: 3,
    mai: 4,
    may: 4,
    jun: 5,
    juin: 5,
    june: 5,
    jul: 6,
    juil: 6,
    juillet: 6,
    july: 6,
    aou: 7,
    aout: 7,
    aug: 7,
    august: 7,
    sep: 8,
    sept: 8,
    septembre: 8,
    september: 8,
    oct: 9,
    octobre: 9,
    october: 9,
    nov: 10,
    novembre: 10,
    november: 10,
    dec: 11,
    decembre: 11,
    december: 11,
  };

  const day = Number.parseInt(dayText ?? "", 10);
  const monthToken = (monthText ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  const year = Number.parseInt(m[3] ?? "", 10);
  let hour = Number.parseInt(m[4] ?? "", 10);
  const minute = Number.parseInt(m[5] ?? "", 10);
  const second = Number.parseInt(m[6] ?? "0", 10);
  const meridiem = m[7];
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  const month = monthMap[monthToken];
  if (month == null) return null;
  const wall = Date.UTC(year, month, day, hour, minute, second);
  // Unambiguous abbreviation: its own offset. Otherwise (CST, IST, BST, or
  // one we don't know) the wall time is read in the importer's zone, and as
  // UTC without one; either way the same text always gives the same time.
  let offset: number | undefined = ZONE_OFFSETS[m[8] ?? ""];
  if (offset === undefined && timeZone) {
    const first = zoneOffsetMinutes(timeZone, wall);
    // Second pass corrects for a DST switch between wall time and UTC.
    offset =
      first === null
        ? undefined
        : (zoneOffsetMinutes(timeZone, wall - first * 60_000) ?? first);
  }
  return Math.floor(wall / 1000) - (offset ?? 0) * 60;
}

type TakeoutHtmlRow = {
  videoId: string;
  channelId: string;
  startedAt: number;
  /** False when the date couldn't be read and startedAt is the import time. */
  dated: boolean;
  videoTitle: string | null;
  channelName: string | null;
};

function parseRowsFromTakeoutHtml(
  payload: string,
  timeZone?: string,
): TakeoutHtmlRow[] {
  const rows: TakeoutHtmlRow[] = [];
  const blockRe =
    /<div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">([\s\S]*?)<\/div>/g;
  for (const match of payload.matchAll(blockRe)) {
    const block = match[1] ?? "";
    const links = Array.from(
      block.matchAll(/<a href="([^"]+)">([\s\S]*?)<\/a>/g),
    );
    if (links.length < 2) continue;

    const watchUrl = links[0]?.[1] ?? "";
    const channelUrl = links[1]?.[1] ?? "";
    const videoId = parseVideoId(watchUrl);
    if (!videoId) continue;
    const channelId =
      channelUrl.match(/\/channel\/([^/?#]+)/)?.[1] ?? "unknown";

    const trailing = block.slice(
      (links[1]?.index ?? 0) + (links[1]?.[0]?.length ?? 0),
    );
    const dateText = stripHtml(trailing);
    const parsedAt = parseTakeoutDate(dateText, timeZone);
    const startedAt = parsedAt ?? nowUnix();
    const channelName = stripHtml(links[1]?.[2] ?? "") || null;
    rows.push({
      videoId,
      channelId,
      startedAt,
      dated: parsedAt !== null,
      videoTitle: parseTakeoutTitle(stripHtml(links[0]?.[2] ?? "")),
      channelName,
    });
  }
  return rows;
}

function splitCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === undefined) continue;
    if (c === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (c === "," && !inQuotes) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

function parseSubscriptionChannelIds(csv: string): string[] {
  const lines = csv
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return [];

  const ids: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (
      i === 0 &&
      (/id des cha|channel id|channel_id|nom de la cha/i.test(line) ||
        (/channel url/i.test(line) && /title/i.test(line)))
    ) {
      continue;
    }

    const urlMatch = line.match(
      /youtube\.com\/channel\/([A-Za-z0-9_-]{10,64})/i,
    );
    if (urlMatch?.[1]) {
      const canon = normalizeYoutubeChannelId(urlMatch[1]);
      if (looksLikeYoutubeChannelId(canon)) ids.push(canon);
      continue;
    }

    const cells = splitCsvRow(line);
    let picked: string | null = null;
    for (const cell of cells) {
      const t = cell.replace(/^"+|"+$/g, "").trim();
      if (!t) continue;
      const canon = normalizeYoutubeChannelId(t);
      if (looksLikeYoutubeChannelId(canon)) {
        picked = canon;
        break;
      }
    }
    if (picked) {
      ids.push(picked);
      continue;
    }

    const first = cells[0]?.replace(/^"+|"+$/g, "").trim() ?? "";
    if (first) {
      const canon = normalizeYoutubeChannelId(first);
      if (looksLikeYoutubeChannelId(canon)) ids.push(canon);
    }
  }
  return Array.from(new Set(ids));
}

/** Each video once, at its latest watch, in the order first seen. */
export function latestWatchPerVideo<
  T extends { videoId: string; startedAt: number },
>(rows: readonly T[]): T[] {
  const byVideo = new Map<string, T>();
  for (const row of rows) {
    const kept = byVideo.get(row.videoId);
    if (!kept || row.startedAt > kept.startedAt) byVideo.set(row.videoId, row);
  }
  return [...byVideo.values()];
}

export const takeoutRouter = router({
  /** What the account already holds, so the import guide can say so. */
  counts: protectedProcedure.query(({ ctx }) => {
    const videos =
      ctx.db
        .select({ n: sql<number>`count(*)` })
        .from(watchHistory)
        .where(
          and(
            eq(watchHistory.userId, ctx.userId),
            eq(watchHistory.isDeleted, 0),
          ),
        )
        .get()?.n ?? 0;
    const channels =
      ctx.db
        .select({ n: sql<number>`count(*)` })
        .from(subscriptions)
        .where(eq(subscriptions.userId, ctx.userId))
        .get()?.n ?? 0;
    return { videos, channels };
  }),
  importHistory: protectedProcedure
    .input(takeoutInputSchema)
    .mutation(({ ctx, input }) => {
      const importedFullWatchSeconds = inferImportedFullWatchSeconds(
        ctx.db,
        ctx.userId,
      );
      const rows: Array<{
        userId: number;
        videoId: string;
        channelId: string;
        startedAt: number;
        durationWatched: number;
        completed: number;
        isDeleted: number;
        createdAt: number;
        // The titles are what the recommender's taste profile and the keyword
        // suggestions read; without them an import is only ids and channels.
        videoTitle: string | null;
        channelName: string | null;
      }> = [];
      // Indexes into rows of records without a date: their startedAt is now,
      // so as plays they would be added again on every re-import.
      const undated = new Set<number>();

      const raw = input.payloadJson.trim();
      const looksLikeHtml =
        raw.startsWith("<!DOCTYPE html") ||
        raw.startsWith("<html") ||
        raw.includes('<div class="content-cell');

      if (looksLikeHtml) {
        const htmlRows = parseRowsFromTakeoutHtml(raw, input.timeZone);
        for (const item of htmlRows) {
          if (!item.dated) undated.add(rows.length);
          rows.push({
            userId: ctx.userId,
            videoId: item.videoId,
            channelId: item.channelId,
            startedAt: item.startedAt,
            durationWatched: importedFullWatchSeconds,
            completed: 1,
            isDeleted: 0,
            createdAt: item.startedAt,
            videoTitle: item.videoTitle,
            channelName: item.channelName,
          });
        }
      } else {
        const parsed = JSON.parse(input.payloadJson) as unknown;
        if (!Array.isArray(parsed)) {
          throw new Error(
            "Expected Takeout watch-history JSON array or watch-history.html file.",
          );
        }

        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const o = item as {
            title?: unknown;
            titleUrl?: unknown;
            subtitles?: unknown;
            time?: unknown;
          };
          const titleUrl = typeof o.titleUrl === "string" ? o.titleUrl : "";
          const videoId = parseVideoId(titleUrl);
          if (!videoId) continue;

          const dt =
            typeof o.time === "string" ? Date.parse(o.time) : Number.NaN;
          const startedAt = Number.isFinite(dt)
            ? Math.floor(dt / 1000)
            : nowUnix();
          if (!Number.isFinite(dt)) undated.add(rows.length);
          const channelId = parseChannelId(o.subtitles) ?? "unknown";
          rows.push({
            userId: ctx.userId,
            videoId,
            channelId,
            startedAt,
            durationWatched: importedFullWatchSeconds,
            completed: 1,
            isDeleted: 0,
            createdAt: startedAt,
            videoTitle: parseTakeoutTitle(o.title),
            channelName: parseChannelName(o.subtitles),
          });
        }
      }

      // One active row per (user, video), as in migration 0009: Takeout lists
      // every rewatch, so keep each video's latest watch.
      const latest = latestWatchPerVideo(rows);
      let plays = 0;
      let added = 0;
      ctx.db.transaction((tx) => {
        const activeRows = () =>
          tx
            .select({ n: sql<number>`count(*)` })
            .from(watchHistory)
            .where(
              and(
                eq(watchHistory.userId, ctx.userId),
                eq(watchHistory.isDeleted, 0),
              ),
            )
            .get()?.n ?? 0;
        if (input.replaceExisting) {
          tx.delete(watchHistory)
            .where(eq(watchHistory.userId, ctx.userId))
            .run();
          // Only the imported sittings: plays recorded here are not in the file.
          tx.delete(playSessions)
            .where(
              and(
                eq(playSessions.userId, ctx.userId),
                eq(playSessions.origin, "takeout"),
              ),
            )
            .run();
        }
        // Every listed watch, rewatches included, for replay counts and gaps.
        const before = activeRows();
        plays = importTakeoutPlays(
          tx,
          ctx.userId,
          rows.filter((_, i) => !undated.has(i)),
        );
        for (const r of latest) {
          // A video already in the history (watched here) keeps its own row;
          // the import only fills in a title or channel name it lacks, so
          // importing again repairs rows from an import that dropped them.
          tx.insert(watchHistory)
            .values(r)
            .onConflictDoUpdate({
              target: [watchHistory.userId, watchHistory.videoId],
              targetWhere: sql`${watchHistory.isDeleted} = 0`,
              set: {
                videoTitle: sql`coalesce(${watchHistory.videoTitle}, excluded.video_title)`,
                channelName: sql`coalesce(${watchHistory.channelName}, excluded.channel_name)`,
              },
            })
            .run();
        }
        added = activeRows() - before;
      });
      clearRecommendationCachesForUser(ctx.userId);

      // imported: videos in the file; added: of those, new to this account;
      // undated: records whose date couldn't be read (no play was added).
      return {
        imported: latest.length,
        added,
        plays,
        undated: undated.size,
      };
    }),
  importSubscriptions: protectedProcedure
    .input(takeoutSubscriptionsInputSchema)
    .mutation(({ ctx, input }) => {
      const channelIds = parseSubscriptionChannelIds(input.payloadCsv);
      const subscribedAt = nowUnix();
      let added = 0;
      ctx.db.transaction((tx) => {
        if (input.replaceExisting) {
          tx.delete(subscriptions)
            .where(eq(subscriptions.userId, ctx.userId))
            .run();
        }
        for (const channelId of channelIds) {
          added += tx
            .insert(subscriptions)
            .values({
              userId: ctx.userId,
              channelId,
              subscribedAt,
            })
            .onConflictDoNothing({
              target: [subscriptions.userId, subscriptions.channelId],
            })
            .run().changes;
        }
      });
      clearRecommendationCachesForUser(ctx.userId);
      return { imported: channelIds.length, added };
    }),
});
