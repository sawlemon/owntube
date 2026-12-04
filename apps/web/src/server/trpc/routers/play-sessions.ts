import { count, eq, sql } from "drizzle-orm";
import { playSessions } from "@/server/db/schema";
import {
  exportPlaySessions,
  playSessionInputSchema,
  recordPlaySession,
} from "@/server/play-sessions/store";
import { protectedProcedure, router } from "@/server/trpc/init";

export const playSessionsRouter = router({
  /** The player's recorder: cumulative totals for one sitting. */
  record: protectedProcedure
    .input(playSessionInputSchema)
    .mutation(({ ctx, input }) => {
      recordPlaySession(ctx.db, ctx.userId, input);
      return { ok: true };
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

  /** Every recorded sitting, for downloading and analysing elsewhere. */
  export: protectedProcedure.query(({ ctx }) =>
    exportPlaySessions(ctx.db, ctx.userId),
  ),
});
