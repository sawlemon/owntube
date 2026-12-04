import { and, asc, eq } from "drizzle-orm";
import type { AppDb } from "@/server/db/client";
import { playSessions } from "@/server/db/schema";
import type { ScoredVideo } from "@/server/recommendation/types";

/**
 * Smart rewatches ("Favourites on Home"): instead of any old video from a
 * channel watched a lot, only videos the user has already come back to, each
 * when it is due by their own rhythm. Built from play sessions (one row per
 * sitting, Takeout imports included), not watch_history, which keeps one row
 * per video and so cannot tell a favourite from a one-off.
 *
 * Measured on the owner's YouTube history (Sep–Nov 2026): 11% of videos were
 * rewatched, but 58% of the repeat plays were of a video already rewatched
 * before; the median gap was 3.7 days, about 2 for songs and 5 for long
 * commentary, and almost nothing came back within half an hour.
 */

/** Plays this close together are one sitting (a replay inside the same visit). */
export const SITTING_GAP_MS = 30 * 60 * 1000;
/**
 * One feed slot in this many is a favourite when nothing else decides (the
 * Home mode does, home-mode.ts): 21% of the owner's plays were repeats, about
 * one in five. No per-channel cap: five channels made 65% of the repeat
 * plays, so the ranking (returns × how due) decides alone.
 */
export const FAVOURITE_EVERY = 5;
/** Favourites kept in the stream: enough for Comfort's three in four of a long scroll. */
const FAVOURITE_MAX = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Fallback return rhythm when a video has too few gaps of its own. */
const MUSIC_GAP_MS = 2 * DAY_MS;
const OTHER_GAP_MS = 5 * DAY_MS;
/** Not offered again sooner than this after the last sitting. */
const MUSIC_MIN_GAP_MS = 1 * DAY_MS;
const OTHER_MIN_GAP_MS = 2 * DAY_MS;
/** Below the strong-pick bar (feed-rotation.ts), so reloads rotate them. */
const FAVOURITE_SCORE = 0.5;

const MUSIC_RE =
  /\b(song|songs|lyric|lyrics|lyrical|music video|audio|jukebox|soundtrack|ost|bgm|full album)\b|\bvevo\b| - topic$/i;

/** Songs and the like come back sooner than long talks; title and channel tell. */
export function looksLikeMusic(title: string, channel: string): boolean {
  return MUSIC_RE.test(title) || MUSIC_RE.test(channel);
}

/** Start times of the sittings, from play start times (sorted ascending). */
export function sittings(startsMs: readonly number[]): number[] {
  const out: number[] = [];
  for (const t of startsMs) {
    const last = out[out.length - 1];
    if (last === undefined || t - last > SITTING_GAP_MS) out.push(t);
  }
  return out;
}

export function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

export type FavouriteStats = {
  videoId: string;
  channelId: string;
  title: string;
  channelName: string | null;
  durationSeconds: number | null;
  sittings: number;
  lastMs: number;
  music: boolean;
  /** The rhythm this video is expected back on, and when it may come again. */
  expectedGapMs: number;
  minGapMs: number;
};

/**
 * How eager a favourite is now: more past returns rank higher, and it ripens
 * towards its usual gap (0 = just watched, 1 = due or overdue). Zero inside the
 * minimum gap.
 */
export function favouriteScore(f: FavouriteStats, nowMs: number): number {
  const since = nowMs - f.lastMs;
  if (since < f.minGapMs) return 0;
  const due = Math.min(1, since / f.expectedGapMs);
  return Math.log1p(f.sittings - 1) * due;
}

/** Per-video sittings and rhythm, for videos with at least two sittings. */
export function favouriteStats(
  rows: readonly {
    videoId: string;
    channelId: string;
    videoTitle: string | null;
    channelName: string | null;
    videoDurationSeconds: number | null;
    startedAtMs: number;
  }[],
): FavouriteStats[] {
  const byVideo = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) {
    const list = byVideo.get(r.videoId);
    if (list) list.push(r);
    else byVideo.set(r.videoId, [r]);
  }
  const out: FavouriteStats[] = [];
  for (const [videoId, list] of byVideo) {
    list.sort((a, b) => a.startedAtMs - b.startedAtMs);
    const starts = sittings(list.map((r) => r.startedAtMs));
    if (starts.length < 2) continue;
    const latest = list[list.length - 1];
    const title =
      [...list].reverse().find((r) => r.videoTitle)?.videoTitle ?? videoId;
    const channelName =
      [...list].reverse().find((r) => r.channelName)?.channelName ?? null;
    const duration =
      [...list].reverse().find((r) => (r.videoDurationSeconds ?? 0) > 0)
        ?.videoDurationSeconds ?? null;
    const music = looksLikeMusic(title, channelName ?? "");
    const gaps = starts.slice(1).map((t, i) => t - (starts[i] ?? t));
    const fallback = music ? MUSIC_GAP_MS : OTHER_GAP_MS;
    out.push({
      videoId,
      channelId: latest?.channelId ?? "unknown",
      title,
      channelName,
      durationSeconds: duration,
      sittings: starts.length,
      lastMs: starts[starts.length - 1] ?? 0,
      music,
      // Its own rhythm once it has a couple of gaps; the kind's until then.
      expectedGapMs:
        gaps.length >= 2 ? Math.max(DAY_MS / 2, median(gaps)) : fallback,
      minGapMs: music ? MUSIC_MIN_GAP_MS : OTHER_MIN_GAP_MS,
    });
  }
  return out;
}

/** The favourites to offer now, best first. */
export function loadFavouriteRewatches(
  db: AppDb,
  userId: number,
  opts: {
    nowSec: number;
    /** Disliked, ignored, collected: never offered again. */
    excludeVideoIds: ReadonlySet<string>;
    blockedChannelIds: ReadonlySet<string>;
  },
): ScoredVideo[] {
  const rows = db
    .select({
      videoId: playSessions.videoId,
      channelId: playSessions.channelId,
      videoTitle: playSessions.videoTitle,
      channelName: playSessions.channelName,
      videoDurationSeconds: playSessions.videoDurationSeconds,
      startedAtMs: playSessions.startedAtMs,
    })
    .from(playSessions)
    .where(and(eq(playSessions.userId, userId), eq(playSessions.isShort, 0)))
    .orderBy(asc(playSessions.startedAtMs))
    .all()
    .filter(
      (r) =>
        !opts.excludeVideoIds.has(r.videoId) &&
        !opts.blockedChannelIds.has(r.channelId),
    );
  const nowMs = opts.nowSec * 1000;
  const scored = favouriteStats(rows).map((f) => ({
    f,
    score: favouriteScore(f, nowMs),
  }));
  // Due ones first, best first. Then the ones not due yet, most returned and
  // most recent first: Home reaches them only at a high share (Comfort, or
  // Auto during a run of rewatching), when the same videos are what's wanted.
  const due = scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.f.sittings - a.f.sittings);
  const notDue = scored
    .filter((x) => x.score === 0 && nowMs - x.f.lastMs > SITTING_GAP_MS)
    .sort((a, b) => b.f.sittings - a.f.sittings || b.f.lastMs - a.f.lastMs);

  const out: ScoredVideo[] = [];
  for (const { f } of [...due, ...notDue]) {
    if (out.length >= FAVOURITE_MAX) break;
    out.push({
      videoId: f.videoId,
      title: f.title,
      channelId: f.channelId,
      channelName: f.channelName ?? undefined,
      durationSeconds:
        f.durationSeconds && f.durationSeconds > 0
          ? f.durationSeconds
          : undefined,
      recommendationReason: { kind: "rewatch" },
      rawScore: FAVOURITE_SCORE,
      candidateSource: "favourite",
    });
  }
  return out;
}

/**
 * Lays favourites into the stream at `share` of the slots (0–1), evenly, after
 * anything that reorders it (the feed's rotation): fresh picks keep their
 * order, favourites keep theirs — or the order of `favouriteOrder` when given
 * (Comfort: the best favourites every time, not rotated away). The stream
 * ends with the fresh picks, so favourites past the share are dropped rather
 * than bunched at the end.
 */
export function spaceFavourites<T>(
  stream: readonly T[],
  isFavourite: (video: T) => boolean,
  share = 1 / FAVOURITE_EVERY,
  favouriteOrder?: readonly T[],
): T[] {
  const fresh: T[] = [];
  const favs: T[] = [];
  for (const v of stream) {
    if (isFavourite(v)) favs.push(v);
    else fresh.push(v);
  }
  if (favouriteOrder) {
    const inStream = new Set(favs);
    favs.splice(
      0,
      favs.length,
      ...favouriteOrder.filter((v) => isFavourite(v) && inStream.has(v)),
    );
  }
  if (favs.length === 0) return [...stream];
  const out: T[] = [];
  let f = 0;
  let n = 0;
  while (n < fresh.length) {
    // A favourite whenever that keeps them at or under the share so far.
    if (f < favs.length && f + 1 <= share * (out.length + 1) + 1e-9) {
      out.push(favs[f++] as T);
    } else {
      out.push(fresh[n++] as T);
    }
  }
  return out;
}
