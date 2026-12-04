"use client";

import { useEffect, useState } from "react";
import { DailyTimeline } from "@/components/insights/daily-timeline";
import { DepthSection } from "@/components/insights/depth-section";
import { fmtDate } from "@/components/insights/format";
import { GapHistogram } from "@/components/insights/gap-histogram";
import { Heatmap } from "@/components/insights/heatmap";
import { Section } from "@/components/insights/section";
import {
  ChannelsList,
  FavouritesList,
  ReplaySpread,
} from "@/components/insights/watch-lists";
import { trpc } from "@/trpc/react";

function Skeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {["a", "b", "c", "d", "e", "f", "g", "h"].map((k) => (
          <div
            key={k}
            className="ot-surface-card h-20 animate-pulse bg-[hsl(var(--muted))]"
          />
        ))}
      </div>
      <div className="ot-surface-card h-52 animate-pulse bg-[hsl(var(--muted))]" />
      <div className="ot-surface-card h-64 animate-pulse bg-[hsl(var(--muted))]" />
    </div>
  );
}

/** "Your watching": everything the play log says, in the viewer's time zone. */
export function InsightsView() {
  // Read after mount so the server and the first client render agree.
  const [timeZone, setTimeZone] = useState<string | null>(null);
  useEffect(() => {
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, []);

  const query = trpc.playSessions.insights.useQuery(
    { timeZone: timeZone ?? "UTC" },
    { enabled: timeZone !== null, staleTime: 60_000 },
  );

  if (query.isError) {
    return (
      <p className="text-sm text-[hsl(var(--destructive))]">
        Couldn't load your watching just now. Try again in a moment.
      </p>
    );
  }
  const data = query.data;
  if (!data) return <Skeleton />;

  const t = data.totals;
  if (t.plays === 0) {
    return (
      <div className="ot-surface-card space-y-1 p-6 text-center">
        <p className="font-medium">Nothing to show yet</p>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          Watch a few videos and this page fills in with when you watch and what
          you come back to.
        </p>
      </div>
    );
  }

  const tiles: [string, string][] = [
    ["Plays", t.plays.toLocaleString()],
    ["Sittings", t.sittings.toLocaleString()],
    ["Different videos", t.videos.toLocaleString()],
    ["Channels", t.channels.toLocaleString()],
    ["Days you watched", t.activeDays.toLocaleString()],
    ["Since", t.firstDate ? fmtDate(t.firstDate) : "–"],
  ];
  if (t.watchedHours > 0) {
    tiles.push([
      "Hours watched",
      t.watchedHours.toLocaleString(undefined, { maximumFractionDigits: 1 }),
    ]);
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {tiles.map(([label, value]) => (
          <article key={label} className="ot-surface-card p-4 shadow-sm">
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              {label}
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
          </article>
        ))}
      </div>
      <p className="-mt-3 text-xs text-[hsl(var(--muted-foreground))]">
        A sitting is one visit to a video: plays of the same video less than 30
        minutes apart count once. Times are in {data.timeZone}.
      </p>

      <Section
        title="When you watch"
        hint="Sittings by day of the week and hour. Darker means more."
      >
        <Heatmap grid={data.heatmap} />
      </Section>

      <Section
        title="Day by day"
        hint="How many sittings each day, and how many of them were videos you'd watched before."
      >
        <DailyTimeline daily={data.daily} />
      </Section>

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

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Top channels" hint="By number of sittings.">
          <ChannelsList items={data.channels} />
        </Section>
        <Section
          title="How often videos are replayed"
          hint="Videos grouped by how many times you've watched them."
        >
          <ReplaySpread items={data.replaySpread} />
        </Section>
      </div>

      {data.depth.values ? (
        <Section
          title="How much you watch"
          hint="Time spent on each play, and what it looks like by device and by where you started it."
        >
          <DepthSection n={data.depth.n} values={data.depth.values} />
        </Section>
      ) : null}
    </div>
  );
}
