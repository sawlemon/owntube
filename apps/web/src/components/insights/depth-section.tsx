import { hourLabel, pct, plural, sentence } from "@/components/insights/format";
import type {
  BreakdownEntry,
  DepthValues,
} from "@/server/play-sessions/insights";

const quiet = "text-[hsl(var(--muted-foreground))]";

const minutes = (m: number) =>
  m >= 60
    ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m`
    : `${Math.round(m)}m`;

function Breakdown({
  title,
  rows,
  label = sentence,
}: {
  title: string;
  rows: readonly BreakdownEntry[];
  label?: (key: string) => string;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="min-w-0 space-y-1.5">
      <p className="text-sm font-medium">{title}</p>
      <table className="w-full text-sm">
        <thead>
          <tr className={`text-left text-xs ${quiet}`}>
            <th className="py-1 font-normal">&nbsp;</th>
            <th className="py-1 text-right font-normal">Plays</th>
            <th className="py-1 text-right font-normal">Typical</th>
            <th className="py-1 text-right font-normal">Finished</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.key}
              className="border-t border-[hsl(var(--border))] tabular-nums"
            >
              <td className="py-1.5 pr-2">{label(r.key)}</td>
              <td className="py-1.5 text-right">{r.n.toLocaleString()}</td>
              <td className="py-1.5 text-right">{minutes(r.medianMinutes)}</td>
              <td className="py-1.5 text-right">
                {r.completionRate === null ? "–" : pct(r.completionRate)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const MODES: Record<string, string> = {
  auto: "Auto",
  comfort: "Comfort",
  explore: "Explore",
  off: "Favourites off",
};

/** Watch time per hour of the day, as a small bar chart. */
function HourBars({ values }: { values: readonly number[] }) {
  const max = Math.max(1, ...values);
  const bars: { hour: number; value: number }[] = [];
  for (let h = 0; h < 24; h++) bars.push({ hour: h, value: values[h] ?? 0 });
  return (
    <div className="overflow-x-auto">
      <svg viewBox="0 0 264 90" className="h-auto w-full min-w-[320px]">
        <title>Minutes watched by hour of the day</title>
        {bars.map((b) => {
          const h = (b.value / max) * 64;
          return (
            <rect
              key={b.hour}
              x={b.hour * 11 + 1}
              y={68 - h}
              width={9}
              height={Math.max(h, b.value > 0 ? 1 : 0)}
              rx={2}
              className="fill-[hsl(var(--primary))]"
            >
              <title>{`${hourLabel(b.hour)}: ${minutes(b.value)} watched`}</title>
            </rect>
          );
        })}
        {[0, 6, 12, 18].map((h) => (
          <text
            key={h}
            x={h * 11 + 5}
            y={84}
            textAnchor="middle"
            className="fill-[hsl(var(--muted-foreground))] text-[9px]"
          >
            {hourLabel(h)}
          </text>
        ))}
      </svg>
    </div>
  );
}

export function DepthSection({
  n,
  values,
}: {
  n: number;
  values: DepthValues;
}) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="space-y-0.5">
          <p className={`text-xs ${quiet}`}>Typical time per play</p>
          <p className="text-2xl font-semibold tabular-nums">
            {minutes(values.medianWatchedMinutes)}
          </p>
        </div>
        <div className="space-y-0.5">
          <p className={`text-xs ${quiet}`}>Watched to the end</p>
          <p className="text-2xl font-semibold tabular-nums">
            {values.completionRate === null ? "–" : pct(values.completionRate)}
          </p>
        </div>
        <div className="col-span-2 space-y-0.5 sm:col-span-1">
          <p className={`text-xs ${quiet}`}>Plays measured</p>
          <p className="text-2xl font-semibold tabular-nums">
            {n.toLocaleString()}
          </p>
        </div>
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-medium">Minutes watched by hour</p>
        <HourBars values={values.hourMinutes} />
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Breakdown title="By device" rows={values.byDevice} />
        <Breakdown title="By where you started it" rows={values.bySource} />
        <Breakdown
          title="By Home mode"
          rows={values.byHomeMode}
          label={(k) => MODES[k] ?? sentence(k)}
        />
      </div>
      <p className={`text-xs ${quiet}`}>
        Based on {plural(n, "play")} where the time you actually watched was
        measured.
      </p>
    </div>
  );
}
