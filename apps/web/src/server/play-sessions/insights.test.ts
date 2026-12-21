import { describe, expect, it } from "vitest";
import {
  computeInsights,
  type InsightRow,
} from "@/server/play-sessions/insights";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const play = (
  over: Partial<InsightRow> & { startedAtMs: number },
): InsightRow => ({
  videoId: "vid-a",
  channelId: "UC-one",
  videoTitle: "A talk about trains",
  channelName: "Trains",
  watchedSeconds: null,
  playWallSeconds: null,
  completed: null,
  reachedEnd: null,
  deviceClass: null,
  source: null,
  homeMode: null,
  ...over,
});

const UTC = (iso: string) => Date.parse(`${iso}Z`);
const NOW = UTC("2026-03-20T12:00:00");

describe("computeInsights", () => {
  it("folds plays of one video under 30 minutes apart into one sitting", () => {
    const t0 = UTC("2026-03-10T10:00:00");
    const out = computeInsights(
      [
        play({ startedAtMs: t0 }),
        play({ startedAtMs: t0 + 10 * MIN }),
        play({ startedAtMs: t0 + 20 * MIN }),
        // A different video at the same time is its own sitting.
        play({ videoId: "vid-b", startedAtMs: t0 + 5 * MIN }),
        // Same video, a day later: a new sitting, and a repeat.
        play({ startedAtMs: t0 + DAY }),
      ],
      { timeZone: "UTC", nowMs: NOW },
    );
    expect(out.totals.plays).toBe(5);
    expect(out.totals.sittings).toBe(3);
    expect(out.totals.videos).toBe(2);
    expect(out.favourites).toHaveLength(1);
    expect(out.favourites[0]).toMatchObject({
      videoId: "vid-a",
      sittings: 2,
      medianGapDays: 1,
    });
  });

  it("ranks favourites by plays, so a looped song beats a daily video", () => {
    const t0 = UTC("2026-03-10T10:00:00");
    const rows: InsightRow[] = [];
    // A talk watched once a day for five days: 5 plays, 5 sittings.
    for (let d = 0; d < 5; d++) rows.push(play({ startedAtMs: t0 + d * DAY }));
    // A song looped in clusters on three days: 10 plays, 3 sittings. Each
    // replay folds into its cluster's sitting, yet it is the most-played
    // video and must top the chart.
    const song = (startedAtMs: number) =>
      play({
        videoId: "song",
        videoTitle: "A song on loop",
        startedAtMs,
      });
    for (const base of [t0, t0 + DAY, t0 + 2 * DAY]) {
      rows.push(song(base + 60 * MIN));
      rows.push(song(base + 70 * MIN));
      rows.push(song(base + 80 * MIN));
    }
    rows.push(song(t0 + 2 * DAY + 90 * MIN));
    const out = computeInsights(rows, { timeZone: "UTC", nowMs: NOW });
    expect(out.favourites[0]).toMatchObject({
      videoId: "song",
      plays: 10,
      sittings: 3,
    });
    expect(out.favourites[1]).toMatchObject({
      videoId: "vid-a",
      plays: 5,
      sittings: 5,
    });
  });

  it("buckets sittings by local weekday and hour (Asia/Kolkata, UTC+5:30)", () => {
    // Tue 2026-03-10 20:00 UTC is Wed 01:30 in Kolkata.
    const at = UTC("2026-03-10T20:00:00");
    const rows = [play({ startedAtMs: at })];
    const utc = computeInsights(rows, { timeZone: "UTC", nowMs: NOW });
    const ist = computeInsights(rows, { timeZone: "Asia/Kolkata", nowMs: NOW });
    expect(utc.heatmap[1]?.[20]).toBe(1); // Tuesday 20:00
    expect(ist.heatmap[2]?.[1]).toBe(1); // Wednesday 01:00
    expect(ist.heatmap.flat().reduce((a, b) => a + b, 0)).toBe(1);
    expect(ist.totals.firstDate).toBe("2026-03-11");
    expect(utc.totals.firstDate).toBe("2026-03-10");
    expect(ist.timeZone).toBe("Asia/Kolkata");
  });

  it("buckets by a zone with daylight saving on the right side of the change", () => {
    // America/New_York: EST (UTC-5) before 8 Mar 2026, EDT (UTC-4) after.
    const winter = UTC("2026-03-02T03:30:00"); // 22:30 on Sunday 1 Mar
    const summer = UTC("2026-03-10T03:30:00"); // 23:30 on Monday 9 Mar
    const out = computeInsights(
      [
        play({ videoId: "w", startedAtMs: winter }),
        play({ videoId: "s", startedAtMs: summer }),
      ],
      { timeZone: "America/New_York", nowMs: NOW },
    );
    expect(out.heatmap[6]?.[22]).toBe(1);
    expect(out.heatmap[0]?.[23]).toBe(1);
  });

  it("falls back to UTC for an unknown zone", () => {
    const out = computeInsights([play({ startedAtMs: NOW - DAY })], {
      timeZone: "Not/AZone",
      nowMs: NOW,
    });
    expect(out.timeZone).toBe("UTC");
    expect(out.totals.plays).toBe(1);
  });

  it("flags heavy days and finds their streaks", () => {
    const rows: InsightRow[] = [];
    let n = 0;
    // Three videos, each first seen on 1 Mar.
    for (const id of ["a", "b", "c"]) {
      rows.push(
        play({ videoId: id, startedAtMs: UTC(`2026-03-01T0${n++}:00:00`) }),
      );
    }
    // 2 and 3 Mar: three repeat sittings each (heavy, a streak of two).
    for (const day of ["02", "03"]) {
      for (const id of ["a", "b", "c"]) {
        rows.push(
          play({
            videoId: id,
            startedAtMs: UTC(
              `2026-03-${day}T1${["a", "b", "c"].indexOf(id)}:00:00`,
            ),
          }),
        );
      }
    }
    // 5 Mar: three brand-new videos (busy, no repeats: not heavy).
    for (const id of ["d", "e", "f"]) {
      rows.push(play({ videoId: id, startedAtMs: UTC("2026-03-05T09:00:00") }));
    }
    // 7 Mar: one repeat only (too few sittings).
    rows.push(play({ videoId: "a", startedAtMs: UTC("2026-03-07T09:00:00") }));

    const out = computeInsights(rows, { timeZone: "UTC", nowMs: NOW });
    const byDate = new Map(out.daily.days.map((d) => [d.date, d]));
    expect(byDate.get("2026-03-01")).toMatchObject({
      sittings: 3,
      heavy: false,
    });
    expect(byDate.get("2026-03-02")).toMatchObject({
      sittings: 3,
      repeats: 3,
      repeatShare: 1,
      heavy: true,
    });
    expect(byDate.get("2026-03-03")?.heavy).toBe(true);
    expect(byDate.get("2026-03-05")?.heavy).toBe(false);
    expect(byDate.get("2026-03-07")?.heavy).toBe(false);
    // Quiet days are present, and the series runs on to today.
    expect(byDate.get("2026-03-04")?.sittings).toBe(0);
    expect(out.daily.days.at(-1)?.date).toBe("2026-03-20");
    expect(out.daily.heavyThreshold).toBe(1);
    expect(out.daily.streaks).toEqual([
      { start: "2026-03-02", end: "2026-03-03", length: 2 },
    ]);
  });

  it("sorts rewatch gaps into buckets, songs apart from everything else", () => {
    const t0 = UTC("2026-01-01T12:00:00");
    const song = (offsetDays: number[]) =>
      offsetDays.map((d) =>
        play({
          videoId: "song",
          videoTitle: "Some Band - Official Lyric Video",
          channelName: "Some Band",
          startedAtMs: t0 + d * DAY,
        }),
      );
    const talk = (offsetDays: number[]) =>
      offsetDays.map((d) =>
        play({ videoId: "talk", startedAtMs: t0 + d * DAY }),
      );
    const out = computeInsights(
      [
        // Song gaps: 0.5d (<1d), 1.5d (1-2d), 3d (2-4d).
        ...song([0, 0.5, 2, 5]),
        // Talk gaps: 10d (1-2w), 30d (4w+).
        ...talk([0, 10, 40]),
      ],
      { timeZone: "UTC", nowMs: t0 + 60 * DAY },
    );
    const by = Object.fromEntries(
      out.rewatchGaps.buckets.map((b) => [b.label, b]),
    );
    expect(by["Under a day"]).toMatchObject({ songs: 1, other: 0 });
    expect(by["1–2 days"]).toMatchObject({ songs: 1, other: 0 });
    expect(by["2–4 days"]).toMatchObject({ songs: 1, other: 0 });
    expect(by["1–2 weeks"]).toMatchObject({ songs: 0, other: 1 });
    expect(by["4+ weeks"]).toMatchObject({ songs: 0, other: 1 });
    expect(out.rewatchGaps.medianDays).toEqual({ songs: 1.5, other: 20 });
    expect(out.favourites.find((f) => f.videoId === "song")?.music).toBe(true);
    expect(out.favourites.find((f) => f.videoId === "talk")?.music).toBe(false);
  });

  it("counts how many times videos were played, and ranks channels", () => {
    const t0 = UTC("2026-02-01T12:00:00");
    const rows: InsightRow[] = [];
    for (let i = 0; i < 10; i++) {
      rows.push(play({ videoId: "x", startedAtMs: t0 + i * DAY }));
    }
    rows.push(
      play({
        videoId: "y",
        channelId: "UC-two",
        channelName: "Two",
        startedAtMs: t0,
      }),
    );
    const out = computeInsights(rows, { timeZone: "UTC", nowMs: NOW });
    const spread = Object.fromEntries(
      out.replaySpread.map((b) => [b.label, b.videos]),
    );
    expect(spread).toMatchObject({ Once: 1, "10+ times": 1, Twice: 0 });
    expect(out.channels[0]).toMatchObject({
      channelId: "UC-one",
      sittings: 10,
      videos: 1,
      repeatShare: 0.9,
    });
    expect(out.totals.channels).toBe(2);
  });

  it("measures depth over the rows that have it and ignores the rest", () => {
    const t0 = UTC("2026-03-01T09:00:00");
    const rows = [
      // No data: nothing recorded, or an empty report.
      play({ videoId: "p", startedAtMs: t0 }),
      play({
        videoId: "q",
        startedAtMs: t0,
        watchedSeconds: 0,
        playWallSeconds: 0,
      }),
      // With data.
      play({
        videoId: "r",
        startedAtMs: t0,
        watchedSeconds: 600,
        playWallSeconds: 620,
        completed: 1,
        deviceClass: "phone",
        source: "home",
        homeMode: "auto",
      }),
      play({
        videoId: "s",
        startedAtMs: t0 + 3 * 60 * MIN,
        watchedSeconds: 1800,
        playWallSeconds: 1800,
        completed: 0,
        deviceClass: "desktop",
        source: "search",
        homeMode: "off",
      }),
    ];
    const out = computeInsights(rows, { timeZone: "UTC", nowMs: NOW });
    expect(out.totals.plays).toBe(4);
    expect(out.totals.watchedHours).toBe(0.7);
    expect(out.depth.n).toBe(2);
    expect(out.depth.views).toBe(2);
    expect(out.depth.measuredSinceMs).toBe(t0);
    const v = out.depth.values;
    expect(v?.medianWatchedMinutes).toBe(20);
    expect(v?.completionRate).toBe(0.5);
    expect(v?.byDevice.map((d) => d.key).sort()).toEqual(["desktop", "phone"]);
    expect(v?.bySource.map((d) => d.key).sort()).toEqual(["home", "search"]);
    expect(v?.byHomeMode.map((d) => d.key).sort()).toEqual(["auto", "off"]);
    expect(v?.hourMinutes[9]).toBe(10);
    expect(v?.hourMinutes[12]).toBe(30);
  });

  it("folds measured plays of one video under 30 minutes apart into one view", () => {
    const t0 = UTC("2026-03-10T10:00:00");
    const out = computeInsights(
      [
        // One viewing split in two, 14 s apart: time adds up, finished if either was.
        play({
          startedAtMs: t0,
          watchedSeconds: 120,
          playWallSeconds: 120,
          completed: 0,
          reachedEnd: 0,
          deviceClass: "phone",
          source: "home",
          homeMode: "auto",
        }),
        play({
          startedAtMs: t0 + 14_000,
          watchedSeconds: 300,
          playWallSeconds: 300,
          completed: 0,
          reachedEnd: 1,
          deviceClass: "desktop",
          source: "search",
          homeMode: "off",
        }),
        // The same video a day later is a view of its own.
        play({
          startedAtMs: t0 + DAY,
          watchedSeconds: 60,
          playWallSeconds: 60,
          completed: 0,
          reachedEnd: 0,
          deviceClass: "phone",
          source: "home",
          homeMode: "auto",
        }),
        // Another video at the same time is its own view.
        play({
          videoId: "vid-b",
          startedAtMs: t0 + 5_000,
          watchedSeconds: 600,
          playWallSeconds: 600,
          completed: 1,
          deviceClass: "phone",
          source: "home",
          homeMode: "auto",
        }),
        // Not measured: it neither folds nor counts.
        play({ startedAtMs: t0 + 60_000 }),
      ],
      { timeZone: "UTC", nowMs: NOW },
    );
    expect(out.depth.n).toBe(4);
    expect(out.depth.views).toBe(3);
    expect(out.depth.measuredSinceMs).toBe(t0);
    const v = out.depth.values;
    // Views: 7 min (finished), 1 min (not), 10 min (finished).
    expect(v?.medianWatchedMinutes).toBe(7);
    expect(v?.completionRate).toBe(0.667);
    // Device, source and mode come from the first play of the view.
    expect(v?.byDevice).toEqual([
      { key: "phone", n: 3, medianMinutes: 7, completionRate: 0.667 },
    ]);
    expect(v?.bySource.map((d) => [d.key, d.n])).toEqual([["home", 3]]);
    expect(v?.byHomeMode.map((d) => [d.key, d.n])).toEqual([["auto", 3]]);
    expect(v?.hourMinutes[10]).toBe(18);
    expect(out.totals.watchedHours).toBe(0.3);
  });

  it("reports the earliest measured play, not the earliest play", () => {
    const t0 = UTC("2026-03-10T10:00:00");
    const out = computeInsights(
      [
        play({ videoId: "old", startedAtMs: t0 - 5 * DAY }),
        play({
          videoId: "x",
          startedAtMs: t0 + DAY,
          watchedSeconds: 60,
          playWallSeconds: 60,
        }),
        play({
          videoId: "y",
          startedAtMs: t0,
          watchedSeconds: 60,
          playWallSeconds: 60,
        }),
      ],
      { timeZone: "UTC", nowMs: NOW },
    );
    expect(out.depth.measuredSinceMs).toBe(t0);
    expect(out.depth.views).toBe(2);
  });

  it("leaves depth empty when no row has data", () => {
    const out = computeInsights([play({ startedAtMs: NOW - DAY })], {
      timeZone: "UTC",
      nowMs: NOW,
    });
    expect(out.depth).toEqual({
      n: 0,
      views: 0,
      measuredSinceMs: null,
      values: null,
    });
    expect(out.totals.watchedHours).toBe(0);
  });

  it("handles no rows at all", () => {
    const out = computeInsights([], { timeZone: "UTC", nowMs: NOW });
    expect(out.totals).toMatchObject({
      plays: 0,
      sittings: 0,
      firstDate: null,
    });
    expect(out.daily.days).toEqual([]);
    expect(out.favourites).toEqual([]);
  });

  it("carries no origin anywhere in its output", () => {
    const out = computeInsights(
      [
        play({ startedAtMs: NOW - 2 * DAY }),
        play({
          startedAtMs: NOW - DAY,
          watchedSeconds: 60,
          playWallSeconds: 60,
        }),
      ],
      { timeZone: "UTC", nowMs: NOW },
    );
    // No `origin` key at any depth, and none of the words that would name one.
    const keys: string[] = [];
    JSON.stringify(out, (key, value) => {
      keys.push(key);
      return value;
    });
    expect(keys).not.toContain("origin");
    const json = JSON.stringify(out);
    expect(json).not.toMatch(/takeout|owntube/i);
  });

  describe("with a range (sinceMs)", () => {
    // Video "a" is watched on 1 Jan, 1 Feb and 1 Mar; the range opens on 15 Jan.
    const SINCE = UTC("2026-01-15T00:00:00");
    const rows = () => [
      play({ videoId: "a", startedAtMs: UTC("2026-01-01T09:00:00") }),
      play({ videoId: "a", startedAtMs: UTC("2026-02-01T09:00:00") }),
      play({ videoId: "a", startedAtMs: UTC("2026-03-01T09:00:00") }),
      play({ videoId: "b", startedAtMs: UTC("2026-01-02T09:00:00") }),
      play({ videoId: "b", startedAtMs: UTC("2026-02-02T09:00:00") }),
    ];
    const opts = { timeZone: "UTC", nowMs: NOW };

    it("leaves out plays before it, keeping the ones exactly at it", () => {
      const all = computeInsights(rows(), opts);
      const ranged = computeInsights(rows(), { ...opts, sinceMs: SINCE });
      expect(all.totals.plays).toBe(5);
      expect(ranged.totals.plays).toBe(3);
      expect(ranged.totals.videos).toBe(2);
      expect(ranged.totals.firstDate).toBe("2026-02-01");

      const edge = computeInsights(
        [play({ startedAtMs: SINCE }), play({ startedAtMs: SINCE - 1 })],
        { ...opts, sinceMs: SINCE },
      );
      expect(edge.totals.plays).toBe(1);
    });

    it("works out rewatch gaps, repeats and favourites over the range only", () => {
      const all = computeInsights(rows(), opts);
      const ranged = computeInsights(rows(), { ...opts, sinceMs: SINCE });
      // Everything: a is back after 31d and 28d, b after 31d.
      expect(all.rewatchGaps.medianDays.other).toBe(31);
      expect(all.totals.repeatSittings).toBe(3);
      // From 15 Jan: a's first sitting in range is 1 Feb (not a repeat), then 1 Mar.
      expect(ranged.totals.sittings).toBe(3);
      expect(ranged.totals.repeatSittings).toBe(1);
      expect(ranged.rewatchGaps.medianDays.other).toBe(28);
      expect(ranged.favourites.map((f) => f.videoId)).toEqual(["a"]);
      expect(ranged.favourites[0]?.sittings).toBe(2);
      expect(ranged.replaySpread.find((b) => b.label === "Once")?.videos).toBe(
        1,
      );
    });

    it("sets the heavy-day threshold from days inside the range only", () => {
      const day = (d: string, ids: string[]) =>
        ids.map((id) =>
          play({ videoId: id, startedAtMs: UTC(`${d}T10:00:00`) }),
        );
      const rowsWithOldHeavy = [
        // Old days, before the range: all repeats once the first sitting is in.
        ...day("2026-03-01", ["a", "b", "c"]),
        ...day("2026-03-02", ["a", "b", "c"]),
        // In range: a busy day of new videos only.
        ...day("2026-03-10", ["d", "e", "f"]),
      ];
      const all = computeInsights(rowsWithOldHeavy, opts);
      const ranged = computeInsights(rowsWithOldHeavy, {
        ...opts,
        sinceMs: UTC("2026-03-05T00:00:00"),
      });
      // Busy-day shares are 0, 1 and 0: the top quarter starts at 0.5.
      expect(all.daily.heavyThreshold).toBe(0.5);
      expect(all.daily.days.some((d) => d.heavy)).toBe(true);
      // Inside the range there is one busy day with no repeats: nothing is heavy.
      expect(ranged.daily.heavyThreshold).toBe(0);
      expect(ranged.daily.days.some((d) => d.heavy)).toBe(false);
      expect(ranged.daily.streaks).toEqual([]);
    });

    it("starts the daily series on the first day of the range", () => {
      const ranged = computeInsights(rows(), { ...opts, sinceMs: SINCE });
      expect(ranged.daily.days[0]).toMatchObject({
        date: "2026-01-15",
        sittings: 0,
      });
      expect(ranged.daily.days.at(-1)?.date).toBe("2026-03-20");
    });

    it("takes depth figures from the range only", () => {
      const deep = (id: string, at: string, watched: number) =>
        play({
          videoId: id,
          startedAtMs: UTC(at),
          watchedSeconds: watched,
          playWallSeconds: watched,
        });
      const ranged = computeInsights(
        [
          deep("a", "2026-01-01T09:00:00", 6000),
          deep("b", "2026-03-01T09:00:00", 600),
        ],
        { ...opts, sinceMs: SINCE },
      );
      expect(ranged.depth.n).toBe(1);
      expect(ranged.totals.watchedHours).toBe(0.2);
    });
  });
});
