import { DEPTH_MIN_VIEWS } from "@/lib/insights-depth";
import {
  looksLikeMusic,
  median,
  SITTING_GAP_MS,
} from "@/server/recommendation/favourites";
import { sittingsWithRepeats } from "@/server/recommendation/home-mode";

/**
 * "Your watching": the whole play log read as one dataset. Pure: rows in, plain
 * JSON out. Every play counts the same; the figures that need what only some
 * rows carry (time actually watched, completion, device, where it was started
 * from, Home mode) are taken over the rows that have it.
 */

/** The columns the insights read. */
export type InsightRow = {
  videoId: string;
  channelId: string;
  videoTitle: string | null;
  channelName: string | null;
  startedAtMs: number;
  watchedSeconds: number | null;
  playWallSeconds: number | null;
  completed: number | null;
  reachedEnd: number | null;
  deviceClass: string | null;
  source: string | null;
  homeMode: string | null;
};

export { DEPTH_MIN_VIEWS };

const DAY_MS = 24 * 60 * 60 * 1000;
const FAVOURITES_MAX = 30;
const CHANNELS_MAX = 20;
/** A day is heavy with at least this many sittings and a top-quarter repeat share. */
const HEAVY_MIN_SITTINGS = 3;
const HEAVY_PERCENTILE = 0.75;

const GAP_BUCKETS = [
  { label: "Under a day", maxDays: 1 },
  { label: "1–2 days", maxDays: 2 },
  { label: "2–4 days", maxDays: 4 },
  { label: "4–7 days", maxDays: 7 },
  { label: "1–2 weeks", maxDays: 14 },
  { label: "2–4 weeks", maxDays: 28 },
  { label: "4+ weeks", maxDays: Number.POSITIVE_INFINITY },
] as const;

const SPREAD_BUCKETS = [
  { label: "Once", max: 1 },
  { label: "Twice", max: 2 },
  { label: "3–4 times", max: 4 },
  { label: "5–9 times", max: 9 },
  { label: "10+ times", max: Number.POSITIVE_INFINITY },
] as const;

export type DailyPoint = {
  /** Local date, YYYY-MM-DD. */
  date: string;
  sittings: number;
  repeats: number;
  repeatShare: number;
  heavy: boolean;
};

export type BreakdownEntry = {
  key: string;
  n: number;
  medianMinutes: number;
  /** Null when none of these rows say whether the video was finished. */
  completionRate: number | null;
};

/**
 * One view of a video with measured watch time: the measured plays of that
 * video less than 30 minutes apart, folded into one. Time is summed; it was
 * finished if any of its plays was; the rest is from its first play.
 */
type DepthView = {
  startedAtMs: number;
  watchedSeconds: number;
  /** 1 finished, 0 not, null when no play of the view says. */
  completed: number | null;
  deviceClass: string | null;
  source: string | null;
  homeMode: string | null;
};

export type DepthValues = {
  medianWatchedMinutes: number;
  completionRate: number | null;
  byDevice: BreakdownEntry[];
  bySource: BreakdownEntry[];
  byHomeMode: BreakdownEntry[];
  /** Index = local hour of the day the play began; total watched minutes. */
  hourMinutes: number[];
};

export type Insights = {
  /** The zone the local times are in (UTC when the one asked for is unknown). */
  timeZone: string;
  totals: {
    plays: number;
    sittings: number;
    /** Sittings of a video already watched earlier in the range. */
    repeatSittings: number;
    videos: number;
    channels: number;
    activeDays: number;
    firstDate: string | null;
    lastDate: string | null;
    watchedHours: number;
  };
  /** Sittings by local weekday (0 = Monday … 6 = Sunday) and hour (0–23). */
  heatmap: number[][];
  daily: {
    /** Every day from the first sitting to today, quiet days included. */
    days: DailyPoint[];
    /** Repeat share a day needs to be heavy; null with too few busy days. */
    heavyThreshold: number | null;
    streaks: { start: string; end: string; length: number }[];
  };
  rewatchGaps: {
    buckets: { label: string; songs: number; other: number }[];
    medianDays: { songs: number | null; other: number | null };
  };
  favourites: {
    videoId: string;
    title: string;
    channelName: string | null;
    /** Sittings (plays under 30 min apart folded): the return rhythm. */
    sittings: number;
    /**
     * Raw plays. The chart ranks and counts by plays, not sittings: a song
     * looped many times in an evening folds into few sittings, and ranking
     * by sittings alone kept the most-played recent song off the chart.
     */
    plays: number;
    medianGapDays: number;
    lastDate: string;
    music: boolean;
  }[];
  channels: {
    channelId: string;
    name: string;
    sittings: number;
    videos: number;
    repeatShare: number;
  }[];
  replaySpread: { label: string; videos: number }[];
  depth: {
    /** Plays that carry measured watch time. */
    n: number;
    /** Those plays folded into views: the unit every depth figure counts. */
    views: number;
    /** Start of the earliest measured play; null when none. */
    measuredSinceMs: number | null;
    /** Counts are always there; read the averages only from DEPTH_MIN_VIEWS views. */
    values: DepthValues | null;
  };
};

const round = (v: number, places = 1) => {
  const f = 10 ** places;
  return Math.round(v * f) / f;
};

/** Linear-interpolated percentile of ascending values. */
function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  const a = sorted[lo] ?? 0;
  const b = sorted[hi] ?? a;
  return a + (b - a) * (at - lo);
}

/** Local date, hour and weekday of a moment in an IANA zone (DST-correct). */
function localClock(timeZone: string) {
  const build = (tz: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
    });
  let zone = timeZone;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = build(zone);
  } catch {
    zone = "UTC";
    fmt = build(zone);
  }
  return {
    timeZone: zone,
    at(ms: number) {
      const p: Record<string, string> = {};
      for (const part of fmt.formatToParts(ms)) p[part.type] = part.value;
      const date = `${p.year}-${p.month}-${p.day}`;
      const sunday0 = new Date(
        Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)),
      ).getUTCDay();
      return {
        date,
        hour: Number(p.hour) % 24,
        weekday: (sunday0 + 6) % 7,
      };
    },
  };
}

/** Every date from `from` to `to` inclusive (YYYY-MM-DD, calendar arithmetic). */
function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  const parse = (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    return Date.UTC(y ?? 1970, (m ?? 1) - 1, day ?? 1);
  };
  const end = parse(to);
  for (let t = parse(from); t <= end; t += DAY_MS) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** Played with usable numbers: not just a time and a video. */
function hasDepth(r: InsightRow): r is InsightRow & { watchedSeconds: number } {
  if (r.watchedSeconds === null) return false;
  return r.watchedSeconds > 0 || (r.playWallSeconds ?? 0) > 0;
}

function completionOf(rows: readonly DepthView[]): number | null {
  const known = rows.filter((r) => r.completed !== null);
  if (known.length === 0) return null;
  return round(known.filter((r) => r.completed === 1).length / known.length, 3);
}

function breakdown(
  views: readonly DepthView[],
  keyOf: (r: DepthView) => string | null,
): BreakdownEntry[] {
  const groups = new Map<string, DepthView[]>();
  for (const r of views) {
    const key = keyOf(r);
    if (key === null || key === "") continue;
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  return [...groups]
    .map(([key, list]) => ({
      key,
      n: list.length,
      medianMinutes: round(median(list.map((r) => r.watchedSeconds / 60))),
      completionRate: completionOf(list),
    }))
    .sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
}

/** Measured plays (oldest first) folded into views, by the rule sittings use. */
function depthViews(
  measured: readonly (InsightRow & { watchedSeconds: number })[],
): DepthView[] {
  const open = new Map<string, { view: DepthView; lastMs: number }>();
  const out: DepthView[] = [];
  for (const r of measured) {
    const finished =
      r.completed === null && r.reachedEnd === null
        ? null
        : r.completed === 1 || r.reachedEnd === 1
          ? 1
          : 0;
    const prev = open.get(r.videoId);
    if (prev && r.startedAtMs - prev.lastMs <= SITTING_GAP_MS) {
      prev.view.watchedSeconds += r.watchedSeconds;
      if (finished !== null) {
        prev.view.completed = Math.max(prev.view.completed ?? 0, finished);
      }
      prev.lastMs = r.startedAtMs;
      continue;
    }
    const view: DepthView = {
      startedAtMs: r.startedAtMs,
      watchedSeconds: r.watchedSeconds,
      completed: finished,
      deviceClass: r.deviceClass,
      source: r.source,
      homeMode: r.homeMode,
    };
    open.set(r.videoId, { view, lastMs: r.startedAtMs });
    out.push(view);
  }
  return out;
}

function depthOf(
  rows: readonly InsightRow[],
  hourOf: (ms: number) => number,
): Insights["depth"] {
  const withData = rows.filter(hasDepth);
  if (withData.length === 0) {
    return { n: 0, views: 0, measuredSinceMs: null, values: null };
  }
  const views = depthViews(withData);
  const hourMinutes = new Array<number>(24).fill(0);
  for (const v of views) {
    const h = hourOf(v.startedAtMs);
    hourMinutes[h] = (hourMinutes[h] ?? 0) + v.watchedSeconds / 60;
  }
  return {
    n: withData.length,
    views: views.length,
    measuredSinceMs: Math.min(...withData.map((r) => r.startedAtMs)),
    values: {
      medianWatchedMinutes: round(
        median(views.map((v) => v.watchedSeconds / 60)),
      ),
      completionRate: completionOf(views),
      byDevice: breakdown(views, (v) => v.deviceClass),
      bySource: breakdown(views, (v) => v.source),
      byHomeMode: breakdown(views, (v) => v.homeMode),
      hourMinutes: hourMinutes.map((m) => round(m)),
    },
  };
}

export function computeInsights(
  input: readonly InsightRow[],
  opts: { timeZone: string; nowMs: number; sinceMs?: number },
): Insights {
  const clock = localClock(opts.timeZone);
  // A range is a window on the log: only plays inside it are folded into
  // sittings, so gaps, favourites and heavy days are all worked out over it.
  const since = opts.sinceMs;
  const rows = input
    .filter((r) => since === undefined || r.startedAtMs >= since)
    .sort((a, b) => a.startedAtMs - b.startedAtMs);

  // One list of plays per video, oldest first; each folded into sittings.
  const byVideo = new Map<string, InsightRow[]>();
  for (const r of rows) {
    const list = byVideo.get(r.videoId);
    if (list) list.push(r);
    else byVideo.set(r.videoId, [r]);
  }

  type Sit = { startMs: number; repeat: boolean };
  type VideoInfo = {
    videoId: string;
    channelId: string;
    title: string;
    channelName: string | null;
    music: boolean;
    plays: number;
    sits: Sit[];
  };
  const videos: VideoInfo[] = [];
  for (const [videoId, list] of byVideo) {
    const latest = (pick: (r: InsightRow) => string | null) =>
      [...list]
        .reverse()
        .map(pick)
        .find((v) => v) ?? null;
    const title = latest((r) => r.videoTitle) ?? videoId;
    const channelName = latest((r) => r.channelName);
    videos.push({
      videoId,
      channelId: list[list.length - 1]?.channelId ?? "unknown",
      title,
      channelName,
      music: looksLikeMusic(title, channelName ?? ""),
      plays: list.length,
      sits: sittingsWithRepeats(list),
    });
  }

  // Heatmap, days and totals over every sitting.
  const heatmap = Array.from({ length: 7 }, () =>
    new Array<number>(24).fill(0),
  );
  const perDay = new Map<string, { sittings: number; repeats: number }>();
  let sittingCount = 0;
  let repeatSittings = 0;
  for (const v of videos) {
    for (const s of v.sits) {
      sittingCount++;
      if (s.repeat) repeatSittings++;
      const c = clock.at(s.startMs);
      const row = heatmap[c.weekday];
      if (row) row[c.hour] = (row[c.hour] ?? 0) + 1;
      const day = perDay.get(c.date) ?? { sittings: 0, repeats: 0 };
      day.sittings++;
      if (s.repeat) day.repeats++;
      perDay.set(c.date, day);
    }
  }

  const activeDates = [...perDay.keys()].sort();
  const firstDate = activeDates[0] ?? null;
  const lastDate = activeDates[activeDates.length - 1] ?? null;

  // Daily series, quiet days included, up to today.
  const today = clock.at(opts.nowMs).date;
  const days: DailyPoint[] = [];
  let heavyThreshold: number | null = null;
  if (firstDate && lastDate) {
    const busyShares = [...perDay.values()]
      .filter((d) => d.sittings >= HEAVY_MIN_SITTINGS)
      .map((d) => d.repeats / d.sittings)
      .sort((a, b) => a - b);
    if (busyShares.length > 0) {
      heavyThreshold = round(percentile(busyShares, HEAVY_PERCENTILE), 3);
    }
    // A chosen range starts the series on its first day, quiet or not.
    const seriesStart = since !== undefined ? clock.at(since).date : firstDate;
    for (const date of dateRange(
      seriesStart < firstDate ? seriesStart : firstDate,
      lastDate > today ? lastDate : today,
    )) {
      const d = perDay.get(date) ?? { sittings: 0, repeats: 0 };
      const repeatShare = d.sittings > 0 ? d.repeats / d.sittings : 0;
      days.push({
        date,
        sittings: d.sittings,
        repeats: d.repeats,
        repeatShare: round(repeatShare, 3),
        // A day with no repeat at all is never heavy, whatever the quarter.
        heavy:
          heavyThreshold !== null &&
          d.sittings >= HEAVY_MIN_SITTINGS &&
          d.repeats > 0 &&
          repeatShare >= heavyThreshold,
      });
    }
  }
  const streaks: Insights["daily"]["streaks"] = [];
  let run: DailyPoint[] = [];
  const closeRun = () => {
    const first = run[0];
    const last = run[run.length - 1];
    if (first && last && run.length >= 2) {
      streaks.push({ start: first.date, end: last.date, length: run.length });
    }
    run = [];
  };
  for (const d of days) {
    if (d.heavy) run.push(d);
    else closeRun();
  }
  closeRun();

  // Gaps between consecutive sittings of one video, songs apart from the rest.
  const gapDays = { songs: [] as number[], other: [] as number[] };
  const gapCounts = GAP_BUCKETS.map(() => ({ songs: 0, other: 0 }));
  for (const v of videos) {
    const kind = v.music ? "songs" : "other";
    for (let i = 1; i < v.sits.length; i++) {
      const gap =
        ((v.sits[i]?.startMs ?? 0) - (v.sits[i - 1]?.startMs ?? 0)) / DAY_MS;
      gapDays[kind].push(gap);
      const at = GAP_BUCKETS.findIndex((b) => gap < b.maxDays);
      const slot = gapCounts[at];
      if (slot) slot[kind]++;
    }
  }

  // Favourites: videos come back to, most plays first (then sittings).
  // Plays, not sittings, decide the ranking: looped plays of a song within
  // one evening are real, repeated listening, and folding them away hid
  // the most-played song below old one-a-day videos. Sittings still gate
  // the list (>= 2) and carry the return rhythm.
  const favourites = videos
    .filter((v) => v.sits.length >= 2)
    .map((v) => {
      const gaps = v.sits
        .slice(1)
        .map(
          (s, i) => (s.startMs - (v.sits[i]?.startMs ?? s.startMs)) / DAY_MS,
        );
      const lastMs = v.sits[v.sits.length - 1]?.startMs ?? 0;
      return {
        videoId: v.videoId,
        title: v.title,
        channelName: v.channelName,
        sittings: v.sits.length,
        plays: v.plays,
        medianGapDays: round(median(gaps)),
        lastMs,
        lastDate: clock.at(lastMs).date,
        music: v.music,
      };
    })
    .sort(
      (a, b) =>
        b.plays - a.plays || b.sittings - a.sittings || b.lastMs - a.lastMs,
    )
    .slice(0, FAVOURITES_MAX)
    .map(({ lastMs: _lastMs, ...f }) => f);

  // Channels by sittings.
  const byChannel = new Map<
    string,
    { name: string | null; sittings: number; repeats: number; videos: number }
  >();
  for (const v of videos) {
    if (v.channelId === "unknown") continue;
    const c = byChannel.get(v.channelId) ?? {
      name: null,
      sittings: 0,
      repeats: 0,
      videos: 0,
    };
    c.name = v.channelName ?? c.name;
    c.sittings += v.sits.length;
    c.repeats += v.sits.filter((s) => s.repeat).length;
    c.videos++;
    byChannel.set(v.channelId, c);
  }
  const channels = [...byChannel]
    .map(([channelId, c]) => ({
      channelId,
      name: c.name ?? "Unknown channel",
      sittings: c.sittings,
      videos: c.videos,
      repeatShare: round(c.repeats / c.sittings, 3),
    }))
    .sort((a, b) => b.sittings - a.sittings || a.name.localeCompare(b.name))
    .slice(0, CHANNELS_MAX);

  // How many times each video was played.
  const spread = SPREAD_BUCKETS.map((b) => ({ label: b.label, videos: 0 }));
  for (const v of videos) {
    const at = SPREAD_BUCKETS.findIndex((b) => v.sits.length <= b.max);
    const slot = spread[at];
    if (slot) slot.videos++;
  }

  const withData = rows.filter(hasDepth);
  const medianOrNull = (v: readonly number[]) =>
    v.length > 0 ? round(median(v)) : null;

  return {
    timeZone: clock.timeZone,
    totals: {
      plays: rows.length,
      sittings: sittingCount,
      repeatSittings,
      videos: videos.length,
      channels: byChannel.size,
      activeDays: perDay.size,
      firstDate,
      lastDate,
      watchedHours: round(
        withData.reduce((sum, r) => sum + r.watchedSeconds, 0) / 3600,
      ),
    },
    heatmap,
    daily: { days, heavyThreshold, streaks },
    rewatchGaps: {
      buckets: GAP_BUCKETS.map((b, i) => ({
        label: b.label,
        songs: gapCounts[i]?.songs ?? 0,
        other: gapCounts[i]?.other ?? 0,
      })),
      medianDays: {
        songs: medianOrNull(gapDays.songs),
        other: medianOrNull(gapDays.other),
      },
    },
    favourites,
    channels,
    replaySpread: spread,
    depth: depthOf(rows, (ms) => clock.at(ms).hour),
  };
}
