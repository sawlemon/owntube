import { plural } from "@/components/insights/format";
import { ShareBar } from "@/components/insights/section";
import type { Insights } from "@/server/play-sessions/insights";

type Gaps = Insights["rewatchGaps"];

const days = (d: number | null) =>
  d === null ? "no returns yet" : `about ${plural(d, "day")}`;

/**
 * How long until you come back to a video, as a share of all the returns of
 * each kind (songs and everything else), so the two shapes compare fairly.
 */
export function GapHistogram({ gaps }: { gaps: Gaps }) {
  const totalSongs = gaps.buckets.reduce((s, b) => s + b.songs, 0);
  const totalOther = gaps.buckets.reduce((s, b) => s + b.other, 0);
  if (totalSongs + totalOther === 0) {
    return (
      <p className="text-sm text-[hsl(var(--muted-foreground))]">
        No video has been watched twice yet.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-1 text-sm sm:grid-cols-2">
        <p>
          <span className="font-medium text-[hsl(var(--primary))]">Songs</span>{" "}
          come back after {days(gaps.medianDays.songs)} (
          {totalSongs.toLocaleString()} returns)
        </p>
        <p>
          <span className="font-medium">Everything else</span> comes back after{" "}
          {days(gaps.medianDays.other)} ({totalOther.toLocaleString()} returns)
        </p>
      </div>
      <ul className="space-y-2.5">
        {gaps.buckets.map((b) => (
          <li
            key={b.label}
            className="grid grid-cols-[5.5rem_1fr] items-center gap-x-3 gap-y-1 text-sm"
          >
            <span className="text-[hsl(var(--muted-foreground))]">
              {b.label}
            </span>
            <div className="space-y-1">
              <ShareBar share={totalSongs ? b.songs / totalSongs : 0} />
              <ShareBar
                share={totalOther ? b.other / totalOther : 0}
                tone="quiet"
              />
            </div>
          </li>
        ))}
      </ul>
      <div className="flex gap-4 text-xs text-[hsl(var(--muted-foreground))]">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[hsl(var(--primary))]" />
          Songs
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[hsl(var(--muted-foreground))]/60" />
          Everything else
        </span>
      </div>
    </div>
  );
}
