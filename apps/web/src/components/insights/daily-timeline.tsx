"use client";

import { useState } from "react";
import { fmtDate, monthLabel, pct, plural } from "@/components/insights/format";
import type { Insights } from "@/server/play-sessions/insights";

const STEP = 7;
const BAR = 5.5;
const CHART_H = 140;
const TOP = 8;
const RANGES = [
  { key: "90", label: "90 days", days: 90 },
  { key: "365", label: "A year", days: 365 },
  { key: "all", label: "All time", days: Number.POSITIVE_INFINITY },
] as const;

type Daily = Insights["daily"];

/**
 * One bar per day: sittings of videos you'd played before (strong colour) on
 * top of new ones (grey). Heavy rewatching days are shaded; runs of them get a
 * bar under the axis.
 */
export function DailyTimeline({ daily }: { daily: Daily }) {
  const [range, setRange] = useState<(typeof RANGES)[number]["key"]>("90");
  const span = RANGES.find((r) => r.key === range)?.days ?? 90;
  const shown = Number.isFinite(span) ? daily.days.slice(-span) : daily.days;
  const max = Math.max(1, ...shown.map((d) => d.sittings));
  const width = shown.length * STEP + 4;
  const height = TOP + CHART_H + 26;

  const indexOf = new Map(shown.map((d, i) => [d.date, i]));
  const streaks = daily.streaks
    .filter((s) => indexOf.has(s.end) || indexOf.has(s.start))
    .map((s) => {
      const from = indexOf.get(s.start) ?? 0;
      const to = indexOf.get(s.end) ?? shown.length - 1;
      return { ...s, from, to };
    });
  const longest = [...daily.streaks]
    .sort((a, b) => b.length - a.length || b.end.localeCompare(a.end))
    .slice(0, 4);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {RANGES.map((r) => (
          <button
            key={r.key}
            type="button"
            aria-pressed={range === r.key}
            onClick={() => setRange(r.key)}
            className={`rounded-full border border-[hsl(var(--border))] px-3 py-1 text-sm font-medium ${
              range === r.key
                ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
                : "hover:bg-[hsl(var(--accent))]"
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div
        className="overflow-x-auto pb-1"
        ref={(el) => {
          // Newest days are the ones that matter: start scrolled to the end.
          if (el) el.scrollLeft = el.scrollWidth;
        }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width={width}
          height={height}
          className="max-w-none"
        >
          <title>Sittings per day, with heavy rewatching days shaded</title>
          {shown.map((d, i) => {
            const x = i * STEP;
            const total = (d.sittings / max) * CHART_H;
            const repeat = (d.repeats / max) * CHART_H;
            return (
              <g key={d.date}>
                <rect
                  x={x}
                  y={TOP}
                  width={STEP}
                  height={CHART_H}
                  fillOpacity={d.heavy ? 0.16 : 0}
                  className="fill-[hsl(var(--primary))]"
                >
                  <title>
                    {`${fmtDate(d.date)}: ${plural(d.sittings, "sitting")}${
                      d.sittings > 0
                        ? `, ${pct(d.repeatShare)} of them videos you'd watched before`
                        : ""
                    }${d.heavy ? ". A heavy rewatching day." : ""}`}
                  </title>
                </rect>
                {d.sittings > 0 ? (
                  <>
                    <rect
                      x={x + 1}
                      y={TOP + CHART_H - total}
                      width={BAR}
                      height={Math.max(0, total - repeat)}
                      className="fill-[hsl(var(--muted-foreground))]"
                      fillOpacity={0.35}
                    />
                    <rect
                      x={x + 1}
                      y={TOP + CHART_H - repeat}
                      width={BAR}
                      height={repeat}
                      className="fill-[hsl(var(--primary))]"
                    />
                  </>
                ) : null}
                {d.date.endsWith("-01") ? (
                  <text
                    x={x}
                    y={TOP + CHART_H + 20}
                    className="fill-[hsl(var(--muted-foreground))] text-[9px]"
                  >
                    {monthLabel(d.date)}
                  </text>
                ) : null}
              </g>
            );
          })}
          <line
            x1={0}
            x2={width}
            y1={TOP + CHART_H + 0.5}
            y2={TOP + CHART_H + 0.5}
            className="stroke-[hsl(var(--border))]"
          />
          {streaks.map((s) => (
            <rect
              key={s.start}
              x={s.from * STEP}
              y={TOP + CHART_H + 4}
              width={(s.to - s.from + 1) * STEP}
              height={3}
              rx={1.5}
              className="fill-[hsl(var(--primary))]"
            >
              <title>
                {`${plural(s.length, "heavy day")} in a row, ${fmtDate(s.start, false)} to ${fmtDate(s.end, false)}`}
              </title>
            </rect>
          ))}
        </svg>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[hsl(var(--primary))]" />
          Watched before
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[hsl(var(--muted-foreground))]/35" />
          New to you
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[hsl(var(--primary))]/16" />
          Heavy rewatching day
        </span>
      </div>

      {daily.heavyThreshold !== null ? (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          A day counts as heavy with at least 3 sittings and{" "}
          {pct(daily.heavyThreshold)} or more of them videos you'd watched
          before: your top quarter of busy days.
        </p>
      ) : (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          Heavy days show up once you have a few days with 3 or more sittings.
        </p>
      )}

      {longest.length > 0 ? (
        <div className="space-y-1">
          <p className="text-sm font-medium">Longest runs of heavy days</p>
          <ul className="space-y-0.5 text-sm text-[hsl(var(--muted-foreground))]">
            {longest.map((s) => (
              <li key={s.start}>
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
