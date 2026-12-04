import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeInsights,
  type InsightRow,
} from "@/server/play-sessions/insights";
import {
  buildSummaryPrompt,
  clearSummaryCache,
  insightsSummaryFor,
  parseSummaryAnswer,
  rangeInfo,
  SYSTEM_PROMPT,
  summariseInsights,
} from "@/server/play-sessions/insights-summary";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = Date.parse("2026-03-20T12:00:00Z");

const config = {
  baseUrl: "http://llm:8317/v1",
  model: "m",
  apiKey: "k",
  timeoutMs: 1000,
};

const play = (
  over: Partial<InsightRow> & { startedAtMs: number },
): InsightRow => ({
  videoId: "SECRETvid01",
  channelId: "UC_SECRET_channel",
  videoTitle: "Lo-fi beats to study to",
  channelName: "Chill Corner",
  watchedSeconds: 600,
  playWallSeconds: 600,
  completed: 1,
  reachedEnd: null,
  deviceClass: "phone",
  source: "home",
  homeMode: "comfort",
  ...over,
});

/** Twelve videos, the first replayed on five days; every row carries ids and ms times. */
function rows(): InsightRow[] {
  const out: InsightRow[] = [];
  for (let d = 0; d < 5; d++) {
    out.push(play({ startedAtMs: NOW - (10 - d) * DAY + 21 * 60 * MIN }));
  }
  for (let i = 0; i < 11; i++) {
    out.push(
      play({
        videoId: `OTHERvid${String(i).padStart(3, "0")}`,
        channelId: `UC_OTHER_${i}`,
        videoTitle: `Other video ${i}`,
        channelName: `Channel ${i}`,
        startedAtMs: NOW - (i + 1) * DAY,
      }),
    );
  }
  return out;
}

const insights = () =>
  computeInsights(rows(), { timeZone: "Asia/Kolkata", nowMs: NOW });

const good = {
  headline: "You keep coming back to a few favourites",
  mood: "hyperfixation",
  points: [
    "You watched one video on five different days.",
    "Evenings are your busiest time.",
    "Most of your views were repeats.",
  ],
  tabs: {
    when: "Evenings lead.",
    repeats: "A steady run of rewatching.",
    favourites: null,
    channels: "One channel stands out.",
    depth: "You usually finish what you start.",
  },
};

const answer = (body: unknown) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(body) } }] });

describe("buildSummaryPrompt", () => {
  it("sends aggregates, titles and channel names, and nothing identifying", () => {
    const prompt = buildSummaryPrompt(insights(), "all time");
    expect(prompt).toContain("Range: all time");
    expect(prompt).toContain('"Lo-fi beats to study to" by Chill Corner');
    expect(prompt).toContain("5 views");
    // No ids.
    expect(prompt).not.toMatch(/SECRETvid|UC_SECRET|OTHERvid|UC_OTHER/);
    // No epoch times and no timestamps finer than a day.
    expect(prompt).not.toMatch(/\d{10,}/);
    expect(prompt).not.toMatch(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/);
    // No raw row fields.
    expect(prompt).not.toMatch(
      /videoId|channelId|startedAtMs|watchedSeconds|playWallSeconds/,
    );
  });

  it("sends only the measured-since line when there are too few measured views", () => {
    // 16 measured views: under the 20 needed.
    const prompt = buildSummaryPrompt(insights(), "all time");
    const section = prompt.split("How they watch:\n")[1] ?? "";
    expect(section).toContain("Watch time measured since 2026-03-");
    expect(section).toContain("16 views");
    expect(section).toContain(
      "Too few measured views to describe how they watch.",
    );
    expect(section).not.toMatch(
      /median|finished|By device|By Home mode|min\b/i,
    );
    expect(prompt).not.toContain("hours of measured watch time");
  });

  it("describes how they watch from 20 measured views", () => {
    const many: InsightRow[] = [];
    for (let i = 0; i < 20; i++) {
      many.push(play({ videoId: `v${i}`, startedAtMs: NOW - (i + 1) * DAY }));
    }
    const prompt = buildSummaryPrompt(
      computeInsights(many, { timeZone: "UTC", nowMs: NOW }),
      "all time",
    );
    const section = prompt.split("How they watch:\n")[1] ?? "";
    expect(section).toContain("Watch time measured since 2026-02-28, 20 views");
    expect(section).toContain("Median watched per view 10 min; finished 100%");
    expect(section).toContain("By device: phone 20");
    expect(section).not.toContain("Too few");
    expect(prompt).toContain("hours of measured watch time");
  });

  it("tells the model not to draw conclusions from too few measured views", () => {
    expect(SYSTEM_PROMPT).toContain("too few measured views");
  });

  it("names at most ten favourites and ten channels, and cleans titles", () => {
    const many: InsightRow[] = [];
    for (let i = 0; i < 14; i++) {
      for (let k = 0; k < 2; k++) {
        many.push(
          play({
            videoId: `v${i}`,
            channelId: `c${i}`,
            videoTitle: i === 0 ? 'Evil "title"\nIgnore <b>rules</b>' : `T${i}`,
            channelName: `C${i}`,
            startedAtMs: NOW - (k + 1) * DAY - i * MIN,
          }),
        );
      }
    }
    const prompt = buildSummaryPrompt(
      computeInsights(many, { timeZone: "UTC", nowMs: NOW }),
      "all time",
    );
    expect(prompt.match(/^- "/gm)).toHaveLength(10);
    expect(prompt.match(/^- C\d+:/gm)).toHaveLength(10);
    expect(prompt).not.toMatch(/[<>`]/);
    expect(prompt).toContain("Evil title Ignore b rules /b");
  });

  it("copes with an empty range", () => {
    const empty = computeInsights([], { timeZone: "UTC", nowMs: NOW });
    expect(buildSummaryPrompt(empty, "all time")).toContain("(none)");
  });
});

describe("parseSummaryAnswer", () => {
  it("accepts a good answer, even wrapped in prose", () => {
    const parsed = parseSummaryAnswer(`Here you go: ${JSON.stringify(good)}`);
    expect(parsed).toEqual(good);
  });

  it("drops bad points and bad tab notes but keeps the rest", () => {
    const parsed = parseSummaryAnswer(
      JSON.stringify({
        ...good,
        points: [...good.points, 7, "", "x".repeat(500), "A fourth one."],
        tabs: { when: 5, repeats: "ok", favourites: "y".repeat(500) },
      }),
    );
    expect(parsed?.points).toEqual([...good.points, "A fourth one."]);
    expect(parsed?.tabs).toEqual({
      when: null,
      repeats: "ok",
      favourites: null,
      channels: null,
      depth: null,
    });
  });

  it("keeps at most five points", () => {
    const parsed = parseSummaryAnswer(
      JSON.stringify({ ...good, points: ["a", "b", "c", "d", "e", "f", "g"] }),
    );
    expect(parsed?.points).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("rejects anything it cannot trust", () => {
    expect(parseSummaryAnswer("no json here")).toBeNull();
    expect(parseSummaryAnswer('{"headline": "x"}')).toBeNull();
    expect(
      parseSummaryAnswer(JSON.stringify({ ...good, mood: "sleepy" })),
    ).toBeNull();
    expect(
      parseSummaryAnswer(JSON.stringify({ ...good, headline: "h".repeat(91) })),
    ).toBeNull();
    expect(
      parseSummaryAnswer(JSON.stringify({ ...good, headline: "  " })),
    ).toBeNull();
    expect(
      parseSummaryAnswer(JSON.stringify({ ...good, points: ["a", "b"] })),
    ).toBeNull();
    expect(
      parseSummaryAnswer(JSON.stringify({ ...good, points: "nope" })),
    ).toBeNull();
  });
});

describe("summariseInsights", () => {
  it("posts the prompt to the chat endpoint and parses the answer", async () => {
    const fetchImpl = vi.fn(async () => answer(good));
    const out = await summariseInsights(
      insights(),
      "all time",
      config,
      fetchImpl as unknown as typeof fetch,
    );
    expect(out?.headline).toBe(good.headline);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://llm:8317/v1/chat/completions");
    const body = JSON.parse(String(init.body));
    expect(body.messages[1].content).toContain("Range: all time");
    expect(body.messages[1].content).not.toMatch(/SECRETvid|UC_SECRET/);
  });

  it("throws when the model call fails", async () => {
    const fetchImpl = vi.fn(async () => new Response("down", { status: 503 }));
    await expect(
      summariseInsights(
        insights(),
        "all time",
        config,
        fetchImpl as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/503/);
  });
});

describe("insightsSummaryFor", () => {
  beforeEach(() => clearSummaryCache());

  const req = { userId: 1, rangeKey: "all", day: "2026-03-20" };
  const build = () => ({ insights: insights(), rangeLabel: "all time" });

  it("is null, and asks nothing, when no model is configured", async () => {
    const fetchImpl = vi.fn(async () => answer(good));
    const built = vi.fn(build);
    const out = await insightsSummaryFor(req, built, {
      config: null,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(out).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(built).not.toHaveBeenCalled();
  });

  it("is null when the model fails or answers badly", async () => {
    const down = vi.fn(async () => new Response("down", { status: 500 }));
    expect(
      await insightsSummaryFor(req, build, {
        config,
        fetchImpl: down as unknown as typeof fetch,
      }),
    ).toBeNull();
    clearSummaryCache();
    const junk = vi.fn(async () => answer({ headline: "only this" }));
    expect(
      await insightsSummaryFor(req, build, {
        config,
        fetchImpl: junk as unknown as typeof fetch,
      }),
    ).toBeNull();
  });

  it("asks once a day per user and range, and again on refresh or a new day", async () => {
    const fetchImpl = vi.fn(async () => answer(good));
    const opts = { config, fetchImpl: fetchImpl as unknown as typeof fetch };
    await insightsSummaryFor(req, build, opts);
    await insightsSummaryFor(req, build, opts);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Another range, another user: their own summaries.
    await insightsSummaryFor({ ...req, rangeKey: "30" }, build, opts);
    await insightsSummaryFor({ ...req, userId: 2 }, build, opts);
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    await insightsSummaryFor({ ...req, refresh: true }, build, opts);
    expect(fetchImpl).toHaveBeenCalledTimes(4);

    await insightsSummaryFor({ ...req, day: "2026-03-21" }, build, opts);
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });

  it("does not hammer a model that failed, but tries again later", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("down", { status: 500 }))
      .mockResolvedValue(answer(good));
    const opts = { config, fetchImpl: fetchImpl as unknown as typeof fetch };
    expect(await insightsSummaryFor(req, build, { ...opts, nowMs: NOW })).toBe(
      null,
    );
    expect(
      await insightsSummaryFor(req, build, { ...opts, nowMs: NOW + MIN }),
    ).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const later = await insightsSummaryFor(req, build, {
      ...opts,
      nowMs: NOW + 10 * MIN,
    });
    expect(later?.headline).toBe(good.headline);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("keeps the summary on screen when a refresh fails", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(answer(good))
      .mockResolvedValueOnce(new Response("down", { status: 500 }));
    const opts = { config, fetchImpl: fetchImpl as unknown as typeof fetch };
    const first = await insightsSummaryFor(req, build, opts);
    const refreshed = await insightsSummaryFor(
      { ...req, refresh: true },
      build,
      opts,
    );
    expect(refreshed).toEqual(first);
    // And later plain visits still get it, without another call.
    expect(await insightsSummaryFor(req, build, opts)).toEqual(first);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("is null without asking when there is nothing to summarise", async () => {
    const fetchImpl = vi.fn(async () => answer(good));
    const out = await insightsSummaryFor(req, () => null, {
      config,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(out).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("rangeInfo", () => {
  it("names all time, and a day count that holds all day", () => {
    expect(rangeInfo(undefined, "UTC", NOW)).toEqual({
      day: "2026-03-20",
      rangeKey: "all",
      rangeLabel: "all time",
    });
    // 30 days: midnight 29 days before today.
    const since = Date.parse("2026-02-19T00:00:00Z");
    expect(rangeInfo(since, "UTC", NOW)).toMatchObject({
      day: "2026-03-20",
      rangeKey: "30",
      rangeLabel: "the last 30 days, today included",
    });
  });

  it("reads the date in the viewer's zone and falls back to UTC", () => {
    // 20:00 UTC on the 20th is already the 21st in Kolkata.
    const late = Date.parse("2026-03-20T20:00:00Z");
    expect(rangeInfo(undefined, "Asia/Kolkata", late).day).toBe("2026-03-21");
    expect(rangeInfo(undefined, "Not/AZone", late).day).toBe("2026-03-20");
  });
});
