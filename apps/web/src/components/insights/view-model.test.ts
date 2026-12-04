import { describe, expect, it } from "vitest";
import { rampStep } from "@/components/insights/palette";
import {
  bucketDays,
  busiestSummary,
  monthTicks,
  parseTab,
  sinceMsFor,
  windowLabel,
} from "@/components/insights/view-model";
import type { DailyPoint } from "@/server/play-sessions/insights";

const grid = () =>
  Array.from({ length: 7 }, () => new Array<number>(24).fill(0));

describe("parseTab", () => {
  it("knows the five tabs and falls back to the first", () => {
    expect(parseTab("depth")).toBe("depth");
    expect(parseTab("channels")).toBe("channels");
    expect(parseTab("nope")).toBe("when");
    expect(parseTab(null)).toBe("when");
  });
});

describe("sinceMsFor", () => {
  it("is all of it for All, and local midnight N-1 days back otherwise", () => {
    const now = new Date(2026, 2, 20, 15, 30);
    expect(sinceMsFor("all", now)).toBeUndefined();
    expect(sinceMsFor("30", now)).toBe(new Date(2026, 1, 19).getTime());
    expect(sinceMsFor("90", now)).toBe(new Date(2025, 11, 21).getTime());
    // The same all day: a steady query key.
    expect(sinceMsFor("30", new Date(2026, 2, 20, 0, 1))).toBe(
      sinceMsFor("30", new Date(2026, 2, 20, 23, 59)),
    );
  });
});

describe("windowLabel", () => {
  it("writes two-hour windows the way people say them", () => {
    expect(windowLabel(21)).toBe("9–11 pm");
    expect(windowLabel(11)).toBe("11 am–1 pm");
    expect(windowLabel(22)).toBe("10 pm–12 am");
    expect(windowLabel(7)).toBe("7–9 am");
  });
});

describe("busiestSummary", () => {
  it("is null with nothing watched", () => {
    expect(busiestSummary(grid())).toBeNull();
  });

  it("names a weekday evening habit", () => {
    const g = grid();
    for (const d of [0, 1, 2, 3, 4]) {
      (g[d] as number[])[21] = 6;
      (g[d] as number[])[22] = 5;
    }
    (g[5] as number[])[10] = 1;
    expect(busiestSummary(g)).toBe("Busiest: weekday evenings, 9–11 pm");
  });

  it("names a weekend morning habit", () => {
    const g = grid();
    for (const d of [5, 6]) {
      (g[d] as number[])[9] = 8;
      (g[d] as number[])[10] = 7;
    }
    (g[1] as number[])[20] = 1;
    expect(busiestSummary(g)).toBe("Busiest: weekend mornings, 9–11 am");
  });

  it("drops the weekday/weekend when both keep the same pace", () => {
    const g = grid();
    for (let d = 0; d < 7; d++) (g[d] as number[])[15] = 4;
    expect(busiestSummary(g)).toBe("Busiest: afternoons, 2–4 pm");
  });
});

describe("rampStep", () => {
  it("is 0 for none and 1 to 5 for the rest, strongest at the maximum", () => {
    expect(rampStep(0, 10)).toBe(0);
    expect(rampStep(1, 100)).toBe(1);
    expect(rampStep(10, 10)).toBe(5);
    expect(rampStep(5, 10)).toBeGreaterThan(rampStep(1, 10));
  });
});

const dayList = (from: string, n: number): DailyPoint[] => {
  const start = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => ({
    date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
    sittings: 2,
    repeats: 1,
    repeatShare: 0.5,
    heavy: i % 10 === 0,
  }));
};

describe("bucketDays", () => {
  it("keeps days while there are few, then weeks, then months", () => {
    expect(bucketDays(dayList("2026-01-01", 90)).unit).toBe("day");
    const weeks = bucketDays(dayList("2026-01-01", 400));
    expect(weeks.unit).toBe("week");
    expect(weeks.buckets.length).toBeLessThanOrEqual(120);
    const months = bucketDays(dayList("2023-01-01", 1500));
    expect(months.unit).toBe("month");
    expect(months.buckets.length).toBeLessThanOrEqual(120);
  });

  it("adds up what is in each bucket and maps dates to buckets", () => {
    // 2026-01-01 is a Thursday: the first week holds 4 days (to Sunday 4 Jan).
    const out = bucketDays(dayList("2026-01-01", 200));
    expect(out.unit).toBe("week");
    const first = out.buckets[0];
    expect(first).toMatchObject({
      key: "2025-12-29",
      days: 4,
      sittings: 8,
      repeats: 4,
      heavyDays: 1,
    });
    expect(out.indexOf.get("2026-01-04")).toBe(0);
    expect(out.indexOf.get("2026-01-05")).toBe(1);
    const total = out.buckets.reduce((s, b) => s + b.sittings, 0);
    expect(total).toBe(400);
  });
});

describe("monthTicks", () => {
  it("labels month changes without crowding or running off the end", () => {
    const { buckets } = bucketDays(dayList("2026-01-01", 90));
    const ticks = monthTicks(buckets);
    expect(ticks[0]?.label).toBe("Jan 2026");
    expect(ticks.map((t) => t.label)).toContain("Feb");
    expect(ticks.every((t) => t.index / buckets.length <= 0.88)).toBe(true);
  });
});
