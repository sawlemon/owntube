"use client";

import { BarChart } from "@/components/insights/bar-chart";
import {
  fmtMoment,
  hourLabel,
  minutes,
  num,
  pct,
  plural,
  sentence,
} from "@/components/insights/format";
import {
  categoricalColour,
  deviceColour,
  modeColour,
  PALETTE,
} from "@/components/insights/palette";
import { Section } from "@/components/insights/section";
import { useTip } from "@/components/insights/tooltip";
import { DEPTH_MIN_VIEWS } from "@/lib/insights-depth";
import type { BreakdownEntry, Insights } from "@/server/play-sessions/insights";

const quiet = "text-[hsl(var(--muted-foreground))]";

const MODES: Record<string, string> = {
  auto: "Auto",
  comfort: "Comfort",
  explore: "Explore",
  off: "Favourites off",
};

function Breakdown({
  id,
  title,
  rows,
  label = sentence,
  colourOf,
  countsOnly,
}: {
  id: string;
  title: string;
  rows: readonly BreakdownEntry[];
  label?: (key: string) => string;
  colourOf: (key: string) => string;
  /** Too few views for averages: show only how many. */
  countsOnly: boolean;
}) {
  const tip = useTip();
  const total = rows.reduce((s, r) => s + r.n, 0);
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className={`text-left text-xs ${quiet}`}>
            <th className="py-1 font-normal">
              <span className="sr-only">{title}</span>
            </th>
            <th className="py-1 text-right font-normal">Views</th>
            {countsOnly ? null : (
              <>
                <th className="py-1 text-right font-normal">Typical</th>
                <th className="py-1 text-right font-normal">Finished</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.key}
              {...tip.bind(`${id}:${r.key}`, {
                title: label(r.key),
                rows: countsOnly
                  ? [
                      {
                        label: "Views measured",
                        value: num(r.n),
                        colour: colourOf(r.key),
                      },
                    ]
                  : [
                      {
                        label: "Views measured",
                        value: `${num(r.n)} (${pct(r.n / total)})`,
                        colour: colourOf(r.key),
                      },
                      {
                        label: "Typical time",
                        value: minutes(r.medianMinutes),
                      },
                      {
                        label: "Finished",
                        value:
                          r.completionRate === null
                            ? "–"
                            : pct(r.completionRate),
                      },
                    ],
              })}
              className="border-t border-[hsl(var(--border))] tabular-nums data-[tip-active=true]:bg-[hsl(var(--accent))]"
            >
              <td className="py-1.5 pr-2">
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: colourOf(r.key) }}
                  />
                  {label(r.key)}
                </span>
              </td>
              <td className="py-1.5 text-right">{num(r.n)}</td>
              {countsOnly ? null : (
                <>
                  <td className="py-1.5 text-right">
                    {minutes(r.medianMinutes)}
                  </td>
                  <td className="py-1.5 text-right">
                    {r.completionRate === null ? "–" : pct(r.completionRate)}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** Watch time per hour of the day. */
function HourBars({ values }: { values: readonly number[] }) {
  const max = Math.max(1, ...values);
  return (
    <BarChart
      label="Minutes watched by hour of the day"
      height="h-32"
      items={HOURS.map((h) => {
        const v = values[h] ?? 0;
        return {
          key: String(h),
          segments: [{ share: v / max, colour: PALETTE.volume }],
          tip: {
            title: `${hourLabel(h)} to ${hourLabel((h + 1) % 24)}`,
            rows: [
              { label: "Watched", value: minutes(v), colour: PALETTE.volume },
            ],
          },
        };
      })}
      ticks={[0, 6, 12, 18].map((h) => ({ index: h, label: hourLabel(h) }))}
    />
  );
}

function Figure({ label, children }: { label: string; children: string }) {
  return (
    <div className="space-y-0.5">
      <p className={`text-xs ${quiet}`}>{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{children}</p>
    </div>
  );
}

export function DepthSection({
  depth,
  watchedHours,
  timeZone,
}: {
  depth: Insights["depth"];
  watchedHours: number;
  timeZone: string;
}) {
  // A cached result from before these fields existed has neither of them.
  const { values, measuredSinceMs } = depth;
  const views = depth.views ?? 0;
  if (!values) return null;
  const enough = views >= DEPTH_MIN_VIEWS;
  // Sources are an open set: colour them in the order they are listed.
  const sourceOrder = values.bySource.map((r) => r.key);
  return (
    <div className="space-y-4">
      {measuredSinceMs == null ? null : (
        <p className={`text-sm ${quiet}`}>
          Watch time is measured from {fmtMoment(measuredSinceMs, timeZone)}:{" "}
          {plural(views, "view")} so far.
        </p>
      )}

      {enough ? (
        <>
          <Section title="How much you watch">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Figure label="Hours watched">
                {watchedHours.toLocaleString(undefined, {
                  maximumFractionDigits: 1,
                })}
              </Figure>
              <Figure label="Typical time per view">
                {minutes(values.medianWatchedMinutes)}
              </Figure>
              <Figure label="Finished">
                {values.completionRate === null
                  ? "–"
                  : pct(values.completionRate)}
              </Figure>
              <Figure label="Views measured">{num(views)}</Figure>
            </div>
          </Section>

          <Section title="Minutes watched by hour">
            <HourBars values={values.hourMinutes} />
          </Section>
        </>
      ) : (
        <div className="ot-surface-card space-y-1 p-6 text-center">
          <p className="font-medium">
            Still measuring — these figures appear after {DEPTH_MIN_VIEWS} views
            ({num(views)} so far).
          </p>
        </div>
      )}

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        {values.byDevice.length > 0 ? (
          <Section title="By device">
            <Breakdown
              id="device"
              title="Device"
              rows={values.byDevice}
              colourOf={deviceColour}
              countsOnly={!enough}
            />
          </Section>
        ) : null}
        {values.bySource.length > 0 ? (
          <Section title="By where you started it">
            <Breakdown
              id="source"
              title="Where you started it"
              rows={values.bySource}
              colourOf={(k) => categoricalColour(sourceOrder.indexOf(k))}
              countsOnly={!enough}
            />
          </Section>
        ) : null}
        {values.byHomeMode.length > 0 ? (
          <Section title="By Home mode">
            <Breakdown
              id="mode"
              title="Home mode"
              rows={values.byHomeMode}
              label={(k) => MODES[k] ?? sentence(k)}
              colourOf={modeColour}
              countsOnly={!enough}
            />
          </Section>
        ) : null}
      </div>
    </div>
  );
}
