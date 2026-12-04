"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  RepeatTimeline,
  SittingsPerDay,
} from "@/components/insights/daily-timeline";
import { DepthSection } from "@/components/insights/depth-section";
import { num, pct, plural } from "@/components/insights/format";
import { GapHistogram } from "@/components/insights/gap-histogram";
import { Heatmap } from "@/components/insights/heatmap";
import { RangePicker } from "@/components/insights/range-picker";
import { Section } from "@/components/insights/section";
import {
  SummaryCard,
  SummarySkeleton,
  TabNote,
} from "@/components/insights/summary-card";
import { panelDomId, TabBar, tabDomId } from "@/components/insights/tab-bar";
import { TooltipProvider } from "@/components/insights/tooltip";
import {
  busiestSummary,
  parseTab,
  RANGES,
  type RangeId,
  sinceMsFor,
  type TabId,
} from "@/components/insights/view-model";
import {
  ChannelsList,
  FavouritesList,
  ReplaySpread,
} from "@/components/insights/watch-lists";
import type { Insights } from "@/server/play-sessions/insights";
import { trpc } from "@/trpc/react";

const quiet = "text-[hsl(var(--muted-foreground))]";

function Skeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="ot-surface-card h-56 animate-pulse bg-[hsl(var(--muted))]" />
      <div className="ot-surface-card h-52 animate-pulse bg-[hsl(var(--muted))]" />
    </div>
  );
}

/** plays · videos · % rewatched · active days */
function overviewLine(t: Insights["totals"]): string {
  const rewatched = t.sittings > 0 ? t.repeatSittings / t.sittings : 0;
  return [
    plural(t.plays, "play"),
    plural(t.videos, "video"),
    `${pct(rewatched)} rewatched`,
    plural(t.activeDays, "active day"),
  ].join(" · ");
}

function Empty({ range }: { range: RangeId }) {
  const label = RANGES.find((r) => r.id === range)?.label.toLowerCase();
  return (
    <div className="ot-surface-card space-y-1 p-6 text-center">
      <p className="font-medium">
        {range === "all"
          ? "Nothing to show yet"
          : `No plays in the last ${label}`}
      </p>
      <p className={`text-sm ${quiet}`}>
        {range === "all"
          ? "Watch a few videos and this page fills in with when you watch and what you come back to."
          : "Try a longer range to see more of your watching."}
      </p>
    </div>
  );
}

function Panel({ tab, data }: { tab: TabId; data: Insights }) {
  switch (tab) {
    case "when":
      return (
        <div className="space-y-4">
          <Section
            title="When you watch"
            hint={busiestSummary(data.heatmap) ?? "Sittings by day and hour."}
          >
            <Heatmap grid={data.heatmap} />
          </Section>
          <Section
            title="Sittings per day"
            hint="One bar for each day; touch or hover for the numbers."
          >
            <SittingsPerDay daily={data.daily} />
          </Section>
        </div>
      );
    case "repeats":
      return (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
          <Section
            title="Day by day"
            hint="How much of each day was videos you'd watched before."
          >
            <RepeatTimeline daily={data.daily} />
          </Section>
          <Section
            title="How often videos are replayed"
            hint="Videos grouped by how many times you've watched them."
          >
            <ReplaySpread items={data.replaySpread} />
          </Section>
        </div>
      );
    case "favourites":
      return (
        <div className="grid min-w-0 gap-4 lg:grid-cols-2 lg:items-start">
          <Section
            title="How soon you come back"
            hint="The wait between one sitting of a video and the next."
          >
            <GapHistogram gaps={data.rewatchGaps} />
          </Section>
          <Section
            title="Your favourites"
            hint="Videos you keep coming back to, most visits first."
          >
            <FavouritesList items={data.favourites} />
          </Section>
        </div>
      );
    case "channels":
      return (
        <Section title="Top channels" hint="By number of sittings.">
          <ChannelsList items={data.channels} />
        </Section>
      );
    case "depth":
      return data.depth.values ? (
        <DepthSection
          n={data.depth.n}
          values={data.depth.values}
          watchedHours={data.totals.watchedHours}
        />
      ) : (
        <div className="ot-surface-card space-y-1 p-6 text-center">
          <p className="font-medium">No watch-time figures in this range yet</p>
          <p className={`text-sm ${quiet}`}>
            Time watched, how often videos are finished and the device you used
            are measured as you play. They will show up here as you watch.
          </p>
        </div>
      );
  }
}

/** "Your watching": everything the play log says, in the viewer's time zone. */
export function InsightsView() {
  const searchParams = useSearchParams();
  const tab = parseTab(searchParams.get("tab"));
  const [range, setRange] = useState<RangeId>("all");

  // Read after mount so the server and the first client render agree.
  const [timeZone, setTimeZone] = useState<string | null>(null);
  useEffect(() => {
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, []);

  // Fixed for the day, so the same range is the same query (and the cache holds).
  const sinceMs = useMemo(() => sinceMsFor(range), [range]);
  const query = trpc.playSessions.insights.useQuery(
    { timeZone: timeZone ?? "UTC", sinceMs },
    {
      enabled: timeZone !== null,
      staleTime: 60_000,
      // Keep what is on screen while the new range loads.
      placeholderData: (prev) => prev,
    },
  );

  // The tab lives in the URL (?tab=), so a reload keeps it; no navigation needed.
  const selectTab = useCallback((id: TabId) => {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", id);
    window.history.replaceState(null, "", url);
  }, []);

  // The AI summary is its own query: the charts never wait on it, and it is
  // hidden when there is none (no model set up, or it failed).
  const utils = trpc.useUtils();
  const summaryInput = useMemo(
    () => ({ timeZone: timeZone ?? "UTC", sinceMs }),
    [timeZone, sinceMs],
  );
  const summaryQuery = trpc.playSessions.insightsSummary.useQuery(
    summaryInput,
    {
      enabled: timeZone !== null,
      // The server keeps one a day; asking again is the Refresh button's job.
      staleTime: 30 * 60_000,
      retry: false,
      refetchOnWindowFocus: false,
    },
  );
  const [refreshing, setRefreshing] = useState(false);
  const refreshSummary = useCallback(async () => {
    setRefreshing(true);
    try {
      const fresh = await utils.playSessions.insightsSummary.fetch(
        { ...summaryInput, refresh: true },
        { staleTime: 0 },
      );
      utils.playSessions.insightsSummary.setData(summaryInput, fresh);
    } catch {
      // Keep the summary on screen.
    } finally {
      setRefreshing(false);
    }
  }, [utils, summaryInput]);
  const summary = summaryQuery.data ?? null;

  const data = query.data;
  const updating = query.isFetching && query.isPlaceholderData;

  return (
    <TooltipProvider>
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Your watching
            </h1>
            <p className={`text-sm ${quiet}`} aria-live="polite">
              {data
                ? data.totals.plays > 0
                  ? overviewLine(data.totals)
                  : "No plays in this range"
                : "Loading…"}
            </p>
          </div>
          <RangePicker value={range} onChange={setRange} />
        </div>

        {data && data.totals.plays === 0 ? null : summaryQuery.isLoading ? (
          <SummarySkeleton />
        ) : summary ? (
          <SummaryCard
            summary={summary}
            refreshing={refreshing}
            onRefresh={refreshSummary}
          />
        ) : null}

        {query.isError ? (
          <p className="text-sm text-[hsl(var(--destructive))]">
            Couldn't load your watching just now. Try again in a moment.
          </p>
        ) : (
          <>
            <TabBar value={tab} onChange={selectTab} />
            <div
              role="tabpanel"
              id={panelDomId(tab)}
              aria-labelledby={tabDomId(tab)}
              aria-busy={updating || !data}
              className={`min-w-0 transition-opacity ${updating ? "opacity-60" : ""}`}
            >
              {!data ? (
                <Skeleton />
              ) : data.totals.plays === 0 ? (
                <Empty range={range} />
              ) : (
                <div className="space-y-4">
                  <TabNote summary={summary} tab={tab} />
                  <Panel tab={tab} data={data} />
                </div>
              )}
            </div>
            {data && data.totals.plays > 0 ? (
              <p className={`text-xs ${quiet}`}>
                {num(data.totals.sittings)} sittings in all. A sitting is one
                visit to a video: plays of the same video less than 30 minutes
                apart count once. Times are in {data.timeZone}.
              </p>
            ) : null}
          </>
        )}
      </div>
    </TooltipProvider>
  );
}
