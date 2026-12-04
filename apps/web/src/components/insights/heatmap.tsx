"use client";

import { hourLabel, num, WEEKDAYS } from "@/components/insights/format";
import {
  RAMP_STEPS,
  rampColour,
  rampStep,
} from "@/components/insights/palette";
import { useTip } from "@/components/insights/tooltip";
import { windowLabel } from "@/components/insights/view-model";

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const STEPS = Array.from({ length: RAMP_STEPS }, (_, i) => i + 1);

const DAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

/**
 * Weekday × hour of the day. One hue, faint to strong: the more sittings, the
 * stronger. On a narrow screen it scrolls sideways inside its card.
 */
export function Heatmap({ grid }: { grid: readonly (readonly number[])[] }) {
  const tip = useTip();
  const max = Math.max(1, ...grid.flat());

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto pb-1 [scrollbar-color:hsl(var(--muted-foreground)/0.4)_transparent] [scrollbar-width:thin]">
        <div className="grid min-w-[30rem] grid-cols-[2.25rem_repeat(24,minmax(0,1fr))] gap-[3px] text-[10px] text-[hsl(var(--muted-foreground))]">
          <div />
          {HOURS.map((h) => (
            <div
              key={h}
              aria-hidden="true"
              className="h-3 overflow-visible whitespace-nowrap leading-3"
            >
              {h % 3 === 0 ? hourLabel(h) : ""}
            </div>
          ))}
          {WEEKDAYS.map((name, d) => (
            <HeatRow
              key={name}
              name={name}
              d={d}
              row={grid[d] ?? []}
              max={max}
              tip={tip}
            />
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1.5 text-xs text-[hsl(var(--muted-foreground))]">
        <span>Fewer</span>
        {STEPS.map((step) => (
          <span
            key={step}
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-[3px]"
            style={{ backgroundColor: rampColour(step) }}
          />
        ))}
        <span>More sittings</span>
      </div>
    </div>
  );
}

function HeatRow({
  name,
  d,
  row,
  max,
  tip,
}: {
  name: string;
  d: number;
  row: readonly number[];
  max: number;
  tip: ReturnType<typeof useTip>;
}) {
  return (
    <>
      <div className="flex items-center text-[10px]">{name}</div>
      {HOURS.map((h) => {
        const n = row[h] ?? 0;
        const step = rampStep(n, max);
        return (
          <div
            key={h}
            {...tip.bind(`heat:${d}:${h}`, {
              title: `${DAY_NAMES[d]}, ${windowLabel(h, 1)}`,
              rows: [
                {
                  label: n === 1 ? "Sitting" : "Sittings",
                  value: num(n),
                  colour: step > 0 ? rampColour(step) : undefined,
                },
              ],
            })}
            className="aspect-square rounded-[3px] data-[tip-active=true]:outline data-[tip-active=true]:outline-2 data-[tip-active=true]:outline-[hsl(var(--foreground))]"
            style={{
              backgroundColor:
                step > 0 ? rampColour(step) : "hsl(var(--muted))",
            }}
          />
        );
      })}
    </>
  );
}
