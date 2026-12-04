"use client";

import {
  BarChart,
  type BarItem,
  type BarMark,
} from "@/components/insights/bar-chart";
import { fmtDate, num, pct, plural } from "@/components/insights/format";
import { PALETTE } from "@/components/insights/palette";
import { Dot, Legend } from "@/components/insights/section";
import { useTip } from "@/components/insights/tooltip";
import {
  type Bucket,
  bucketDays,
  monthTicks,
} from "@/components/insights/view-model";
import type { Insights } from "@/server/play-sessions/insights";

type Daily = Insights["daily"];

const UNIT_WORD = { day: "day", week: "week", month: "month" } as const;

/** A day is heavy or not; a week or month is when a third of its days were. */
const isHeavy = (b: Bucket) =>
  b.days === 1 ? b.heavyDays > 0 : b.heavyDays * 3 >= b.days;

/** Rose, as a soft band behind a column; stronger the more of it was heavy. */
const band = (b: Bucket) =>
  isHeavy(b)
    ? `rgb(244 63 94 / ${Math.min(0.3, 0.12 + 0.3 * (b.heavyDays / b.days))})`
    : undefined;

type Streak = Daily["streaks"][number];

/**
 * Streaks as stretches of bars. Once bars are weeks or months, two runs can
 * land on the same bar: those become one mark that lists them all.
 */
function streakMarks(
  streaks: readonly Streak[],
  indexOf: ReadonlyMap<string, number>,
): BarMark[] {
  const spans: { from: number; to: number; runs: Streak[] }[] = [];
  for (const s of streaks) {
    const from = indexOf.get(s.start);
    const to = indexOf.get(s.end);
    if (from === undefined || to === undefined) continue;
    const last = spans[spans.length - 1];
    if (last && from <= last.to) {
      last.to = Math.max(last.to, to);
      last.runs.push(s);
    } else spans.push({ from, to, runs: [s] });
  }
  return spans.map(({ from, to, runs }) => ({
    from,
    to,
    colour: PALETTE.heavy,
    tip:
      runs.length === 1 && runs[0]
        ? {
            title: `${plural(runs[0].length, "heavy day")} in a row`,
            rows: [
              { label: "From", value: fmtDate(runs[0].start) },
              { label: "To", value: fmtDate(runs[0].end) },
            ],
          }
        : {
            title: `${runs.length} runs of heavy days`,
            rows: runs.map((r) => ({
              label: plural(r.length, "day"),
              value: `${fmtDate(r.start, false)} to ${fmtDate(r.end, false)}`,
            })),
          },
  }));
}

/** Sittings each day (or week, or month once the history is long). */
export function SittingsPerDay({ daily }: { daily: Daily }) {
  const { unit, buckets } = bucketDays(daily.days);
  const max = Math.max(1, ...buckets.map((b) => b.sittings));
  const items: BarItem[] = buckets.map((b) => ({
    key: b.key,
    segments: [{ share: b.sittings / max, colour: PALETTE.volume }],
    tip: {
      title: b.label,
      rows: [
        { label: "Sittings", value: num(b.sittings), colour: PALETTE.volume },
        {
          label: "Of videos watched before",
          value: num(b.repeats),
          colour: PALETTE.repeat,
        },
      ],
    },
  }));
  return (
    <div className="space-y-2">
      <BarChart
        items={items}
        ticks={monthTicks(buckets)}
        label={`Sittings per ${UNIT_WORD[unit]}`}
      />
      <p className="text-xs text-[hsl(var(--muted-foreground))]">
        {unit === "day"
          ? `Busiest day: ${max} ${max === 1 ? "sitting" : "sittings"}.`
          : `Each bar is a ${UNIT_WORD[unit]}; busiest: ${plural(max, "sitting")}.`}
      </p>
    </div>
  );
}

/**
 * How much of each day went on videos you had watched before. Heavy days (a
 * lot of sittings, and a big share of them repeats) are rose, with a soft band
 * behind; runs of them are underlined.
 */
export function RepeatTimeline({ daily }: { daily: Daily }) {
  const tip = useTip();
  const { unit, buckets, indexOf } = bucketDays(daily.days);
  const items: BarItem[] = buckets.map((b) => {
    const share = b.sittings > 0 ? b.repeats / b.sittings : 0;
    const heavy = isHeavy(b);
    return {
      key: b.key,
      band: band(b),
      segments: [{ share, colour: heavy ? PALETTE.heavy : PALETTE.repeat }],
      tip: {
        title: b.label,
        rows: [
          { label: "Sittings", value: num(b.sittings) },
          {
            label: "Of videos watched before",
            value: `${num(b.repeats)} (${pct(share)})`,
            colour: heavy ? PALETTE.heavy : PALETTE.repeat,
          },
          ...(b.heavyDays > 0
            ? [
                {
                  label: unit === "day" ? "Heavy day" : "Heavy days",
                  value: unit === "day" ? "Yes" : num(b.heavyDays),
                  colour: PALETTE.heavy,
                },
              ]
            : []),
        ],
      },
    };
  });
  const marks = streakMarks(daily.streaks, indexOf);
  const longest = [...daily.streaks]
    .sort((a, b) => b.length - a.length || b.end.localeCompare(a.end))
    .slice(0, 4);

  return (
    <div className="space-y-3">
      <BarChart
        items={items}
        ticks={monthTicks(buckets)}
        marks={marks}
        line={
          unit === "day" && daily.heavyThreshold
            ? { share: daily.heavyThreshold, colour: PALETTE.heavy }
            : undefined
        }
        label={`Share of sittings that were videos watched before, per ${UNIT_WORD[unit]}`}
      />
      <Legend>
        <Dot colour={PALETTE.repeat}>Share watched before</Dot>
        <Dot colour={PALETTE.heavy}>Heavy rewatching day</Dot>
        {unit !== "day" ? <span>Each bar is a {UNIT_WORD[unit]}.</span> : null}
      </Legend>
      <p className="text-sm text-[hsl(var(--muted-foreground))]">
        {daily.heavyThreshold !== null
          ? `A day counts as heavy with at least 3 sittings and ${pct(daily.heavyThreshold)} or more of them videos you'd watched before: your top quarter of busy days in this range.`
          : "Heavy days show up once there are a few days with 3 or more sittings."}
      </p>
      {longest.length > 0 ? (
        <div className="space-y-1">
          <p className="text-sm font-medium">Longest runs of heavy days</p>
          <ul className="space-y-0.5 text-sm text-[hsl(var(--muted-foreground))]">
            {longest.map((s) => (
              <li
                key={s.start}
                {...tip.bind(`run:${s.start}`, {
                  title: `${plural(s.length, "heavy day")} in a row`,
                  rows: [
                    { label: "From", value: fmtDate(s.start) },
                    { label: "To", value: fmtDate(s.end) },
                  ],
                })}
                className="flex items-center gap-2"
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: PALETTE.heavy }}
                />
                {plural(s.length, "day")}, {fmtDate(s.start, false)} to{" "}
                {fmtDate(s.end)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
