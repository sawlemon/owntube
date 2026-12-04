import { and, asc, count, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/server/db/client";
import { playSessions } from "@/server/db/schema";
import { computeInsights } from "@/server/play-sessions/insights";
import {
  insightsSummaryFor,
  rangeInfo,
} from "@/server/play-sessions/insights-summary";
import {
  exportPlaySessions,
  playSessionInputSchema,
  recordPlaySession,
} from "@/server/play-sessions/store";
import { homeModeState } from "@/server/recommendation/home-mode";
import { protectedProcedure, router } from "@/server/trpc/init";

const insightsInput = z.object({
  timeZone: z.string().max(64),
  sinceMs: z.number().int().nonnegative().optional(),
});

function insightsFor(
  db: AppDb,
  userId: number,
  input: z.infer<typeof insightsInput>,
  nowMs: number,
) {
  const rows = db
    .select({
      videoId: playSessions.videoId,
      channelId: playSessions.channelId,
      videoTitle: playSessions.videoTitle,
      channelName: playSessions.channelName,
      startedAtMs: playSessions.startedAtMs,
      watchedSeconds: playSessions.watchedSeconds,
      playWallSeconds: playSessions.playWallSeconds,
      completed: playSessions.completed,
      reachedEnd: playSessions.reachedEnd,
      deviceClass: playSessions.deviceClass,
      source: playSessions.source,
      homeMode: playSessions.homeMode,
    })
    .from(playSessions)
    .where(
      and(
        eq(playSessions.userId, userId),
        input.sinceMs === undefined
          ? undefined
          : gte(playSessions.startedAtMs, input.sinceMs),
      ),
    )
    .orderBy(asc(playSessions.startedAtMs))
    .all();
  return computeInsights(rows, {
    timeZone: input.timeZone,
    nowMs,
    sinceMs: input.sinceMs,
  });
}

export const playSessionsRouter = router({
  /** The player's recorder: cumulative totals for one sitting. */
  record: protectedProcedure
    .input(playSessionInputSchema)
    .mutation(({ ctx, input }) => {
      const home = homeModeState(ctx.db, ctx.userId);
      recordPlaySession(ctx.db, ctx.userId, input, {
        mode: home.enabled ? home.mode : "off",
        favouriteShare: home.share,
      });
      return { ok: true };
    }),

  /** The Home mode switch: the chosen mode and what Auto would give now. */
  homeMode: protectedProcedure.query(({ ctx }) => {
    const home = homeModeState(ctx.db, ctx.userId);
    return {
      enabled: home.enabled,
      mode: home.mode,
      autoShare: home.autoShare,
      share: home.share,
    };
  }),

  /** How much has been recorded, for the Algorithm page. */
  summary: protectedProcedure.query(({ ctx }) => {
    const row = ctx.db
      .select({
        sessions: count(),
        live: sql<number>`coalesce(sum(case when ${playSessions.origin} = 'live' then 1 else 0 end), 0)`,
        videos: sql<number>`count(distinct ${playSessions.videoId})`,
        firstMs: sql<number | null>`min(${playSessions.startedAtMs})`,
      })
      .from(playSessions)
      .where(eq(playSessions.userId, ctx.userId))
      .get();
    return {
      sessions: row?.sessions ?? 0,
      live: row?.live ?? 0,
      videos: row?.videos ?? 0,
      firstMs: row?.firstMs ?? null,
    };
  }),

  /**
   * The play log as charts and figures, in the viewer's time zone: all of it, or
   * only the plays that began at or after `sinceMs`.
   */
  insights: protectedProcedure
    .input(insightsInput)
    .query(({ ctx, input }) =>
      insightsFor(ctx.db, ctx.userId, input, Date.now()),
    ),

  /**
   * A few sentences about the same range, written by the chat model. A query of
   * its own so the charts never wait on it. Null when no model is set up or it
   * fails; once a day per range unless `refresh` asks again.
   */
  insightsSummary: protectedProcedure
    .input(insightsInput.extend({ refresh: z.boolean().optional() }))
    .query(({ ctx, input }) => {
      const nowMs = Date.now();
      const range = rangeInfo(input.sinceMs, input.timeZone, nowMs);
      return insightsSummaryFor(
        {
          userId: ctx.userId,
          rangeKey: range.rangeKey,
          day: range.day,
          refresh: input.refresh,
        },
        () => {
          const insights = insightsFor(ctx.db, ctx.userId, input, nowMs);
          return insights.totals.plays > 0
            ? { insights, rangeLabel: range.rangeLabel }
            : null;
        },
        { nowMs },
      );
    }),

  /** Every recorded sitting, for downloading and analysing elsewhere. */
  export: protectedProcedure.query(({ ctx }) =>
    exportPlaySessions(ctx.db, ctx.userId),
  ),
});
