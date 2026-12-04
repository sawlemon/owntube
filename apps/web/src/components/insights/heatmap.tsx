import { hourLabel, WEEKDAYS } from "@/components/insights/format";

const CELL = 20;
const GAP = 2;
const LEFT = 34;
const TOP = 18;
const STEP = CELL + GAP;

/** Weekday × hour of the day; the more sittings, the stronger the colour. */
export function Heatmap({ grid }: { grid: readonly (readonly number[])[] }) {
  const max = Math.max(1, ...grid.flat());
  const width = LEFT + 24 * STEP;
  const height = TOP + 7 * STEP;

  const cells: { key: string; x: number; y: number; n: number; tip: string }[] =
    [];
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const n = grid[d]?.[h] ?? 0;
      cells.push({
        key: `${d}-${h}`,
        x: LEFT + h * STEP,
        y: TOP + d * STEP,
        n,
        tip: `${WEEKDAYS[d]} ${hourLabel(h)}: ${n.toLocaleString()} ${n === 1 ? "sitting" : "sittings"}`,
      });
    }
  }
  const hourTicks = [0, 3, 6, 9, 12, 15, 18, 21];

  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full min-w-[520px]"
      >
        <title>Sittings by weekday and hour of the day</title>
        {hourTicks.map((h) => (
          <text
            key={h}
            x={LEFT + h * STEP + CELL / 2}
            y={11}
            textAnchor="middle"
            className="fill-[hsl(var(--muted-foreground))] text-[9px]"
          >
            {hourLabel(h)}
          </text>
        ))}
        {WEEKDAYS.map((name, d) => (
          <text
            key={name}
            x={LEFT - 6}
            y={TOP + d * STEP + CELL / 2 + 3}
            textAnchor="end"
            className="fill-[hsl(var(--muted-foreground))] text-[10px]"
          >
            {name}
          </text>
        ))}
        {cells.map((c) => (
          <rect
            key={c.key}
            x={c.x}
            y={c.y}
            width={CELL}
            height={CELL}
            rx={4}
            className={
              c.n === 0
                ? "fill-[hsl(var(--muted))]"
                : "fill-[hsl(var(--primary))]"
            }
            fillOpacity={c.n === 0 ? 1 : 0.18 + 0.82 * Math.sqrt(c.n / max)}
          >
            <title>{c.tip}</title>
          </rect>
        ))}
      </svg>
    </div>
  );
}
