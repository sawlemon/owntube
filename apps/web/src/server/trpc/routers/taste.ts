import { and, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { watchHistory } from "@/server/db/schema";
import { clearRecommendationCachesForUser } from "@/server/recommendation/engine";
import { loadFillerTerms } from "@/server/recommendation/filler-terms";
import { suggestKeywords } from "@/server/recommendation/keyword-suggestions";
import { buildTasteDeckVideos } from "@/server/recommendation/taste-deck-pool";
import { getTopicSuggestions } from "@/server/recommendation/topic-suggestions";
import {
  getUserSettings,
  normalizeTrendingRegionStored,
  upsertUserSettings,
} from "@/server/settings/profile";
import { protectedProcedure, router } from "@/server/trpc/init";

function nowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

const saveKeywordsSchema = z.object({
  // Matches the tasteKeywords store cap (see appSettingsSchema). upsert then
  // normalizes/dedupes to <=96, so an over-long client array is trimmed there.
  keywords: z.array(z.string()).max(96),
});

/** Most recent watches read for keyword suggestions. */
const SUGGESTION_HISTORY_ROWS = 3000;

export const tasteRouter = router({
  /** Topics from the tags and categories of watched videos (distilled by the topic model when set). */
  topicSuggestions: protectedProcedure.query(({ ctx }) =>
    getTopicSuggestions(ctx.db, ctx.userId),
  ),

  refreshTopicSuggestions: protectedProcedure.mutation(({ ctx }) =>
    getTopicSuggestions(ctx.db, ctx.userId, { refresh: true }),
  ),

  /** Keywords mined from the user's watched titles, minus the ones they have. */
  suggestedKeywords: protectedProcedure.query(({ ctx }) => {
    const settings = getUserSettings(ctx.db, ctx.userId);
    const rows = ctx.db
      .select({
        title: watchHistory.videoTitle,
        channelName: watchHistory.channelName,
        watchedAt: watchHistory.startedAt,
      })
      .from(watchHistory)
      .where(
        and(
          eq(watchHistory.userId, ctx.userId),
          eq(watchHistory.isDeleted, 0),
          isNotNull(watchHistory.videoTitle),
        ),
      )
      .orderBy(desc(watchHistory.startedAt))
      .limit(SUGGESTION_HISTORY_ROWS)
      .all();
    return suggestKeywords(
      rows.map((r) => ({ ...r, title: r.title ?? "" })),
      {
        now: nowUnix(),
        exclude: settings.tasteKeywords ?? [],
        filler: loadFillerTerms(ctx.db),
      },
    );
  }),

  deck: protectedProcedure.query(async ({ ctx }) => {
    const settings = getUserSettings(ctx.db, ctx.userId);
    const region = normalizeTrendingRegionStored(settings.trendingRegion);
    return buildTasteDeckVideos(ctx.db, ctx.userId, { region });
  }),

  saveKeywords: protectedProcedure
    .input(saveKeywordsSchema)
    .mutation(({ ctx, input }) => {
      const keywords = input.keywords
        .map((k) => k.trim())
        .filter((k) => k.length > 0);
      upsertUserSettings(ctx.db, ctx.userId, { tasteKeywords: keywords });
      clearRecommendationCachesForUser(ctx.userId);
      return { ok: true as const };
    }),

  complete: protectedProcedure.mutation(({ ctx }) => {
    const ts = nowUnix();
    upsertUserSettings(ctx.db, ctx.userId, {
      tasteOnboardingCompletedAt: ts,
      tasteOnboardingSkippedAt: undefined,
    });
    clearRecommendationCachesForUser(ctx.userId);
    return { ok: true as const };
  }),

  skip: protectedProcedure.mutation(({ ctx }) => {
    const ts = nowUnix();
    upsertUserSettings(ctx.db, ctx.userId, {
      tasteOnboardingSkippedAt: ts,
      tasteOnboardingCompletedAt: undefined,
    });
    clearRecommendationCachesForUser(ctx.userId);
    return { ok: true as const };
  }),
});
