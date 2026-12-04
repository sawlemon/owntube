import { fmtDate, monthLabel } from "@/components/insights/format";
import type { DailyPoint } from "@/server/play-sessions/insights";

/** The tabs, in order; `id` is what `?tab=` carries. */
export const TABS = [
  { id: "when", label: "When" },
  { id: "repeats", label: "Repeats" },
  { id: "favourites", label: "Favourites" },
  { id: "channels", label: "Channels" },
  { id: "depth", label: "Depth" },
] as const;
export type TabId = (typeof TABS)[number]["id"];

/** The tab a `?tab=` value names; the first one for anything else. */
export function parseTab(value: string | null | undefined): TabId {
  return TABS.find((t) => t.id === value)?.id ?? "when";
}

/** The date ranges; `days` is how many calendar days back, today included. */
export const RANGES = [
  { id: "30", label: "30 days", days: 30 },
  { id: "90", label: "90 days", days: 90 },
  { id: "all", label: "All", days: null },
] as const;
export type RangeId = (typeof RANGES)[number]["id"];

/**
 * Where a range starts: midnight, local time, `days - 1` days before today, so
 * the value holds still all day (a steady query key) and "30 days" is today and
 * the 29 before it. Null for all of it.
 */
export function sinceMsFor(
  range: RangeId,
  now: Date = new Date(),
): number | undefined {
  const days = RANGES.find((r) => r.id === range)?.days;
  if (!days) return undefined;
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - (days - 1),
  ).getTime();
}

const clock = (h: number) => {
  const hour = h % 24;
  return `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "am" : "pm"}`;
};

/** 21 → "9–11 pm"; 11 → "11 am–1 pm". */
export function windowLabel(start: number, hours = 2): string {
  const end = start + hours;
  const a = clock(start);
  const b = clock(end);
  const [an, am] = a.split(" ");
  const [bn, bm] = b.split(" ");
  return am === bm ? `${an}–${bn} ${bm}` : `${an} ${am}–${bn} ${bm}`;
}

function periodOf(hour: number): string {
  if (hour >= 17) return "evenings";
  if (hour >= 12) return "afternoons";
  if (hour >= 5) return "mornings";
  return "late nights";
}

const WINDOW = 2;
/** The other group needs this share of the best one's pace to count as "every day". */
const EVERY_DAY = 0.8;

/**
 * One plain line on the heatmap: the busiest two hours, and whether that is a
 * weekday or weekend habit. Null when nothing has been watched.
 */
export function busiestSummary(
  grid: readonly (readonly number[])[],
): string | null {
  const groups = [
    { name: "weekday ", days: [0, 1, 2, 3, 4] },
    { name: "weekend ", days: [5, 6] },
  ];
  // Sittings per weekday-hour in each group, for every two-hour window.
  const pace = (days: number[], start: number) => {
    let sum = 0;
    for (const d of days) {
      for (let h = start; h < start + WINDOW; h++) sum += grid[d]?.[h] ?? 0;
    }
    return sum / (days.length * WINDOW);
  };
  const top = { group: 0, start: 0, pace: 0 };
  for (const [group, g] of groups.entries()) {
    for (let start = 0; start + WINDOW <= 24; start++) {
      const p = pace(g.days, start);
      if (p > top.pace) {
        top.group = group;
        top.start = start;
        top.pace = p;
      }
    }
  }
  if (top.pace === 0) return null;
  const other = groups[1 - top.group];
  const mine = groups[top.group];
  if (!other || !mine) return null;
  const everyDay = pace(other.days, top.start) >= top.pace * EVERY_DAY;
  const prefix = everyDay ? "" : mine.name;
  return `Busiest: ${prefix}${periodOf(top.start)}, ${windowLabel(top.start, WINDOW)}`;
}

export type Bucket = {
  key: string;
  /** Short date for the heading of a tooltip. */
  label: string;
  firstDate: string;
  lastDate: string;
  days: number;
  sittings: number;
  repeats: number;
  heavyDays: number;
};

export type Bucketed = {
  unit: "day" | "week" | "month";
  buckets: Bucket[];
  /** Index of the bucket each date fell in. */
  indexOf: Map<string, number>;
};

const MAX_BARS = 120;

/** Monday on or before a YYYY-MM-DD date. */
function mondayOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  const back = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - back * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Days as they are while there are few enough to draw as bars, otherwise
 * weeks, otherwise months, so a long history still fits the width of a phone.
 */
export function bucketDays(days: readonly DailyPoint[]): Bucketed {
  const unit: Bucketed["unit"] =
    days.length <= MAX_BARS
      ? "day"
      : days.length <= MAX_BARS * 7
        ? "week"
        : "month";
  const keyOf = (date: string) =>
    unit === "day" ? date : unit === "week" ? mondayOf(date) : date.slice(0, 7);
  const buckets: Bucket[] = [];
  const indexOf = new Map<string, number>();
  for (const d of days) {
    const key = keyOf(d.date);
    let b = buckets[buckets.length - 1];
    if (!b || b.key !== key) {
      b = {
        key,
        label: "",
        firstDate: d.date,
        lastDate: d.date,
        days: 0,
        sittings: 0,
        repeats: 0,
        heavyDays: 0,
      };
      buckets.push(b);
    }
    b.lastDate = d.date;
    b.days++;
    b.sittings += d.sittings;
    b.repeats += d.repeats;
    if (d.heavy) b.heavyDays++;
    indexOf.set(d.date, buckets.length - 1);
  }
  for (const b of buckets) {
    b.label =
      unit === "day"
        ? fmtDate(b.firstDate)
        : unit === "week"
          ? `${fmtDate(b.firstDate, false)} to ${fmtDate(b.lastDate)}`
          : fmtDate(b.firstDate).replace(/^\d+ /, ""); // "Mar 2026"
  }
  return { unit, buckets, indexOf };
}

/**
 * Month names along the axis: where the month changes, never so close to the
 * last one that they run together, nor so near the end that they are cut off.
 */
export function monthTicks(
  buckets: readonly Bucket[],
): { index: number; label: string }[] {
  const n = buckets.length;
  const out: { index: number; label: string }[] = [];
  let lastIndex = -n;
  let lastMonth = "";
  buckets.forEach((b, i) => {
    const month = b.firstDate.slice(0, 7);
    if (month === lastMonth) return;
    lastMonth = month;
    if (i - lastIndex < n * 0.1 || i / n > 0.88) return;
    out.push({ index: i, label: monthLabel(b.firstDate) });
    lastIndex = i;
  });
  return out;
}
