import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/server/db/client";
import { playSessions } from "@/server/db/schema";

/**
 * Play sessions: one row per sitting with a video (see schema.ts). The player's
 * recorder reports cumulative totals for its sitting every few seconds; a
 * report can arrive late or twice (keepalive requests on page hide), so the
 * merge only ever grows the counters and takes point-in-time values from the
 * newest report.
 */

const seconds = z
  .number()
  .finite()
  .min(0)
  .max(7 * 86_400);
const count = z.number().int().min(0).max(1_000_000);

export const playSessionInputSchema = z.object({
  sessionKey: z.string().min(8).max(80),
  videoId: z.string().min(1).max(64),
  channelId: z.string().max(64).optional(),
  videoTitle: z.string().max(500).optional(),
  channelName: z.string().max(200).optional(),
  isShort: z.boolean().optional(),
  isLive: z.boolean().optional(),
  startedAtMs: z.number().int().positive(),
  endedAtMs: z.number().int().positive(),
  tzOffsetMinutes: z.number().int().min(-900).max(900).optional(),
  videoDurationSeconds: seconds.optional(),
  startPositionSeconds: seconds.optional(),
  endPositionSeconds: seconds.optional(),
  maxPositionSeconds: seconds.optional(),
  watchedSeconds: seconds.optional(),
  playWallSeconds: seconds.optional(),
  visiblePlaySeconds: seconds.optional(),
  backgroundPlaySeconds: seconds.optional(),
  pausedSeconds: seconds.optional(),
  coverageRatio: z.number().min(0).max(1).optional(),
  /** Played ranges in seconds, merged and sorted. */
  segments: z
    .array(z.tuple([seconds, seconds]))
    .max(400)
    .optional(),
  completed: z.boolean().optional(),
  reachedEnd: z.boolean().optional(),
  seekCount: count.optional(),
  seekForwardSeconds: seconds.optional(),
  seekBackSeconds: seconds.optional(),
  pauseCount: count.optional(),
  bufferCount: count.optional(),
  bufferSeconds: seconds.optional(),
  rateChangeCount: count.optional(),
  maxPlaybackRate: z.number().min(0).max(16).optional(),
  mutedSeconds: seconds.optional(),
  volume: z.number().min(0).max(1).optional(),
  captionsSeconds: seconds.optional(),
  fullscreenSeconds: seconds.optional(),
  pipSeconds: seconds.optional(),
  miniPlayerSeconds: seconds.optional(),
  maxVideoHeight: z.number().int().min(0).max(10_000).optional(),
  source: z.string().max(40).optional(),
  sourcePath: z.string().max(500).optional(),
  deviceClass: z.enum(["phone", "tablet", "desktop"]).optional(),
  os: z.string().max(20).optional(),
  viewportWidth: z.number().int().min(0).max(20_000).optional(),
  viewportHeight: z.number().int().min(0).max(20_000).optional(),
  standalone: z.boolean().optional(),
});

export type PlaySessionInput = z.infer<typeof playSessionInputSchema>;

const flag = (v: boolean | undefined) => (v === undefined ? null : v ? 1 : 0);
const num = <T>(v: T | undefined) => (v === undefined ? null : v);

/** Counters that only grow over a sitting: keep the larger of stored and reported. */
const GROWING = [
  "watched_seconds",
  "play_wall_seconds",
  "visible_play_seconds",
  "background_play_seconds",
  "paused_seconds",
  "coverage_ratio",
  "max_position_seconds",
  "seek_count",
  "seek_forward_seconds",
  "seek_back_seconds",
  "pause_count",
  "buffer_count",
  "buffer_seconds",
  "rate_change_count",
  "max_playback_rate",
  "muted_seconds",
  "captions_seconds",
  "fullscreen_seconds",
  "pip_seconds",
  "mini_player_seconds",
  "max_video_height",
  "completed",
  "reached_end",
] as const;

/** Values of the moment: taken from whichever report is newest. */
const LATEST = [
  "end_position_seconds",
  "volume",
  "segments_json",
  "video_duration_seconds",
  "viewport_width",
  "viewport_height",
] as const;

export function recordPlaySession(
  db: AppDb,
  userId: number,
  input: PlaySessionInput,
  /** The Home mode when the sitting began: written once, on its first report. */
  home?: { mode: string; favouriteShare: number },
): void {
  const now = Math.floor(Date.now() / 1000);
  const set: Record<string, unknown> = {
    endedAtMs: sql`max(${playSessions.endedAtMs}, excluded.ended_at_ms)`,
    updatedAt: now,
    videoTitle: sql`coalesce(excluded.video_title, ${playSessions.videoTitle})`,
    channelName: sql`coalesce(excluded.channel_name, ${playSessions.channelName})`,
  };
  for (const col of GROWING) {
    set[toCamel(col)] = sql.raw(
      `max(coalesce("play_sessions"."${col}", excluded."${col}"), coalesce(excluded."${col}", "play_sessions"."${col}"))`,
    );
  }
  for (const col of LATEST) {
    set[toCamel(col)] = sql.raw(
      `case when excluded."ended_at_ms" >= "play_sessions"."ended_at_ms" then coalesce(excluded."${col}", "play_sessions"."${col}") else coalesce("play_sessions"."${col}", excluded."${col}") end`,
    );
  }

  db.insert(playSessions)
    .values({
      userId,
      sessionKey: input.sessionKey,
      origin: "live",
      videoId: input.videoId,
      channelId: input.channelId ?? "unknown",
      videoTitle: num(input.videoTitle),
      channelName: num(input.channelName),
      isShort: input.isShort ? 1 : 0,
      isLive: input.isLive ? 1 : 0,
      startedAtMs: input.startedAtMs,
      endedAtMs: Math.max(input.startedAtMs, input.endedAtMs),
      tzOffsetMinutes: num(input.tzOffsetMinutes),
      videoDurationSeconds:
        input.videoDurationSeconds === undefined
          ? null
          : Math.round(input.videoDurationSeconds),
      startPositionSeconds: num(input.startPositionSeconds),
      endPositionSeconds: num(input.endPositionSeconds),
      maxPositionSeconds: num(input.maxPositionSeconds),
      watchedSeconds: num(input.watchedSeconds),
      playWallSeconds: num(input.playWallSeconds),
      visiblePlaySeconds: num(input.visiblePlaySeconds),
      backgroundPlaySeconds: num(input.backgroundPlaySeconds),
      pausedSeconds: num(input.pausedSeconds),
      coverageRatio: num(input.coverageRatio),
      segmentsJson: input.segments ? JSON.stringify(input.segments) : null,
      completed: flag(input.completed),
      reachedEnd: flag(input.reachedEnd),
      seekCount: num(input.seekCount),
      seekForwardSeconds: num(input.seekForwardSeconds),
      seekBackSeconds: num(input.seekBackSeconds),
      pauseCount: num(input.pauseCount),
      bufferCount: num(input.bufferCount),
      bufferSeconds: num(input.bufferSeconds),
      rateChangeCount: num(input.rateChangeCount),
      maxPlaybackRate: num(input.maxPlaybackRate),
      mutedSeconds: num(input.mutedSeconds),
      volume: num(input.volume),
      captionsSeconds: num(input.captionsSeconds),
      fullscreenSeconds: num(input.fullscreenSeconds),
      pipSeconds: num(input.pipSeconds),
      miniPlayerSeconds: num(input.miniPlayerSeconds),
      maxVideoHeight: num(input.maxVideoHeight),
      source: num(input.source),
      sourcePath: num(input.sourcePath),
      deviceClass: num(input.deviceClass),
      os: num(input.os),
      viewportWidth: num(input.viewportWidth),
      viewportHeight: num(input.viewportHeight),
      standalone: flag(input.standalone),
      homeMode: home?.mode ?? null,
      favouriteShare: home
        ? Math.round(home.favouriteShare * 1000) / 1000
        : null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [playSessions.userId, playSessions.sessionKey],
      // Never let a report for another video rewrite a sitting.
      setWhere: sql`${playSessions.videoId} = excluded.video_id`,
      set,
    })
    .run();
}

function toCamel(col: string): string {
  return col.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

/** A Takeout watch: only the time and the video are known. */
export type TakeoutPlay = {
  videoId: string;
  channelId: string;
  startedAt: number;
  videoTitle: string | null;
  channelName: string | null;
};

/**
 * Every watch the Takeout file lists, one row each, keyed by video and time so
 * importing the same file again adds nothing.
 */
export function importTakeoutPlays(
  db: Pick<AppDb, "insert">,
  userId: number,
  plays: readonly TakeoutPlay[],
): number {
  const now = Math.floor(Date.now() / 1000);
  let added = 0;
  for (const p of plays) {
    const res = db
      .insert(playSessions)
      .values({
        userId,
        sessionKey: `takeout:${p.videoId}:${p.startedAt}`,
        origin: "takeout",
        videoId: p.videoId,
        channelId: p.channelId,
        videoTitle: p.videoTitle,
        channelName: p.channelName,
        startedAtMs: p.startedAt * 1000,
        endedAtMs: p.startedAt * 1000,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();
    added += res.changes;
  }
  return added;
}

export function deletePlaySessionsForVideo(
  db: Pick<AppDb, "delete">,
  userId: number,
  videoId: string,
): void {
  db.delete(playSessions)
    .where(
      and(eq(playSessions.userId, userId), eq(playSessions.videoId, videoId)),
    )
    .run();
}

/** Every column, oldest first, with which play of its video each row is. */
export function exportPlaySessions(db: AppDb, userId: number) {
  const rows = db
    .select()
    .from(playSessions)
    .where(eq(playSessions.userId, userId))
    .orderBy(asc(playSessions.startedAtMs), asc(playSessions.id))
    .all();
  const playsSoFar = new Map<string, number>();
  return rows.map(({ userId: _u, segmentsJson, ...r }) => {
    const playNumber = (playsSoFar.get(r.videoId) ?? 0) + 1;
    playsSoFar.set(r.videoId, playNumber);
    return {
      ...r,
      playNumber,
      startedAt: new Date(r.startedAtMs).toISOString(),
      segments: segmentsJson,
    };
  });
}
