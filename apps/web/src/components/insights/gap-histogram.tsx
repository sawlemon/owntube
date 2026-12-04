"use client";

import { num, pct, plural } from "@/components/insights/format";
import { PALETTE } from "@/components/insights/palette";
import { Dot, Legend, ShareBar } from "@/components/insights/section";
import { useTip } from "@/components/insights/tooltip";
import type { Insights } from "@/server/play-sessions/insights";

type Gaps = Insights["rewatchGaps"];

const days = (d: number | null) =>
  d === null ? "no returns yet" : `about ${plural(d, "day")}`;

/**
 * How long until you come back to a video, as a share of all the returns of
 * each kind (songs and everything else), so the two shapes compare fairly.
 */
export function GapHistogram({ gaps }: { gaps: Gaps }) {
  const tip = useTip();
  const totalSongs = gaps.buckets.reduce((s, b) => s + b.songs, 0);
  const totalOther = gaps.buckets.reduce((s, b) => s + b.other, 0);
  if (totalSongs + totalOther === 0) {
    return (
      <p className="text-sm text-[hsl(var(--muted-foreground))]">
        No video has been watched twice in this range.
      </p>
    );
  }
  const share = (n: number, total: number) => (total ? n / total : 0);
  return (
    <div className="space-y-4">
      <div className="grid gap-1.5 text-sm sm:grid-cols-2">
        <p className="flex items-start gap-2">
          <span
            aria-hidden="true"
            className="mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: PALETTE.songs }}
          />
          <span>
            <span className="font-medium">Songs</span> come back after{" "}
            {days(gaps.medianDays.songs)} ({plural(totalSongs, "return")})
          </span>
        </p>
        <p className="flex items-start gap-2">
          <span
            aria-hidden="true"
            className="mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: PALETTE.other }}
          />
          <span>
            <span className="font-medium">Everything else</span> comes back
            after {days(gaps.medianDays.other)} ({plural(totalOther, "return")})
          </span>
        </p>
      </div>
      <ul className="space-y-2.5">
        {gaps.buckets.map((b) => (
          <li
            key={b.label}
            {...tip.bind(`gap:${b.label}`, {
              title: `Back after ${b.label.toLowerCase()}`,
              rows: [
                {
                  label: "Songs",
                  value: `${num(b.songs)} (${pct(share(b.songs, totalSongs))})`,
                  colour: PALETTE.songs,
                },
                {
                  label: "Everything else",
                  value: `${num(b.other)} (${pct(share(b.other, totalOther))})`,
                  colour: PALETTE.other,
                },
              ],
            })}
            className="grid grid-cols-[5.25rem_1fr] items-center gap-x-3 gap-y-1 rounded-md py-0.5 text-sm data-[tip-active=true]:bg-[hsl(var(--accent))] sm:grid-cols-[6rem_1fr]"
          >
            <span className="text-xs text-[hsl(var(--muted-foreground))] sm:text-sm">
              {b.label}
            </span>
            <div className="space-y-1">
              <ShareBar
                parts={[
                  {
                    share: share(b.songs, totalSongs),
                    colour: PALETTE.songs,
                  },
                ]}
              />
              <ShareBar
                parts={[
                  {
                    share: share(b.other, totalOther),
                    colour: PALETTE.other,
                  },
                ]}
              />
            </div>
          </li>
        ))}
      </ul>
      <Legend>
        <Dot colour={PALETTE.songs}>Songs</Dot>
        <Dot colour={PALETTE.other}>Everything else</Dot>
        <span>Bars show each kind's share of its own returns.</span>
      </Legend>
    </div>
  );
}
