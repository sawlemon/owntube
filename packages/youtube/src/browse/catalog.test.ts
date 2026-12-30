import {
  channelPageSchema,
  commentPageSchema,
  playlistPageSchema,
  searchResultSchema,
  videoDetailSchema,
  videoSummarySchema,
} from "@owntube/contracts/model";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Log, YTNodes } from "youtubei.js";
import { createCorpusContext } from "../fixtures/context.ts";
import { createReplayFetch } from "../fixtures/replay-fetch.ts";
import { readFixture } from "../fixtures/store.ts";
import { classifyPlayability } from "../playability.ts";
import type { RawPlayerResponse } from "../player.ts";
import {
  Catalog,
  decodeSuggestions,
  heatmapOf,
  optionalWithin,
} from "./catalog.ts";

beforeAll(() => Log.setLevel(Log.Level.NONE));
afterEach(() => vi.useRealTimers());

describe("optional video metadata", () => {
  it("returns undefined without waiting for a slow request", async () => {
    let resolve!: (value: string) => void;
    const slow = new Promise<string>((done) => {
      resolve = done;
    });

    await expect(optionalWithin(slow, 1)).resolves.toBeUndefined();
    resolve("late");
  });

  it("keeps a response that arrives before the deadline", async () => {
    await expect(optionalWithin(Promise.resolve("ready"), 1_000)).resolves.toBe(
      "ready",
    );
  });
});

interface ReplayOptions {
  /** Override the recorded VISIONOS player response (e.g. a played video). */
  player?: RawPlayerResponse;
  /** Receives every fetch URL made after the replay context is created. */
  fetchUrls?: string[];
  /** How `/next` answers after setup: recorded normally, hang forever, or reject. */
  next?: "replay" | "hang" | "reject";
  /** Runs once `/next` has actually been requested. */
  onNextStarted?: () => void;
  onPlayer?: (
    videoId: string,
    priority: "interactive" | "background" | undefined,
  ) => void;
}

/** A Catalog answering only from a recorded corpus entry. */
async function replayed(
  id: string,
  options: ReplayOptions = {},
): Promise<Catalog> {
  const fixture = await readFixture(id);
  const inner = createReplayFetch(fixture.exchanges);
  let fetch: typeof globalThis.fetch = inner;
  if (options.fetchUrls !== undefined || options.next !== undefined) {
    fetch = async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      options.fetchUrls?.push(url);
      if (new URL(url).pathname.endsWith("/next")) {
        if (options.next === "hang") {
          options.onNextStarted?.();
          return new Promise<Response>(() => {});
        }
        if (options.next === "reject") {
          options.onNextStarted?.();
          throw new Error("/next failed");
        }
      }
      return inner(input, init);
    };
  }
  const { ctx } = await createCorpusContext(fetch, undefined);
  // Context creation fetches sw.js_data/config; only count the test's own calls.
  options.fetchUrls?.splice(0);
  // The player response comes from the recording too: the VISIONOS /player exchange.
  const player = fixture.exchanges.find(
    (e) =>
      new URL(e.url).pathname.endsWith("/player") &&
      JSON.stringify(e.requestBody).includes('"VISIONOS"'),
  );
  return new Catalog({
    yt: async () => ctx.yt,
    player: async (videoId, priority) => {
      options.onPlayer?.(videoId, priority);
      const raw =
        options.player ?? ((player?.responseBody ?? {}) as RawPlayerResponse);
      return { raw, unplayable: classifyPlayability(raw.playabilityStatus) };
    },
  });
}

/** Every image URL in a value: entries of thumbnails, avatars and banners, and storyboard templates. */
function imageUrls(value: unknown): string[] {
  const out: string[] = [];
  JSON.stringify(value, (k, v) => {
    if (["thumbnails", "avatars", "banners"].includes(k) && Array.isArray(v)) {
      for (const image of v as Array<{ url?: string }>)
        if (image.url) out.push(image.url);
    }
    if (k === "templateUrl" && typeof v === "string") out.push(v);
    return v;
  });
  return out;
}

function expectNoGoogleImages(value: unknown): void {
  for (const url of imageUrls(value))
    expect(url, url).toMatch(/^\/media\/img\/(yti|yti9|yt3|yt3gu)\//);
}

describe("Catalog on recorded YouTube responses", () => {
  it("maps a video page with exact numbers and dates", async () => {
    const v = videoDetailSchema.parse(
      await (await replayed("catalog-video")).video("dQw4w9WgXcQ"),
    );
    expect(v.title).toMatch(/Never Gonna Give You Up/);
    expect(v.channel).toMatchObject({
      channelId: "UCuAXFkgsw1L7xaCfnd5JJOw",
      name: "Rick Astley",
    });
    expect(v.channel?.subscribers?.approximate).toBe(true);
    expect(v.views?.approximate).toBe(false);
    // No hidden WEB `/player` call: the date comes from `/next`'s day text.
    expect(v.published).toMatchObject({
      at: Date.parse("Oct 25, 2009 00:00:00 UTC"),
      precision: "day",
      text: "Oct 25, 2009",
    });
    expect(v.durationSec).toBe(213);
    expect(v.captions.length).toBeGreaterThan(0);
    expect(v.storyboard?.templateUrl).toMatch(
      /^\/media\/img\/yti\/sb\/dQw4w9WgXcQ\/.*\$M/,
    );
    expect(v.related.length).toBeGreaterThan(10);
    // Regular videos credit their channel; YouTube's Shorts rows do not.
    const regular = v.related.filter((r) => !r.isShort);
    expect(regular.length).toBeGreaterThan(10);
    expect(regular.every((r) => r.channel?.channelId.startsWith("UC"))).toBe(
      true,
    );
    expect(v.unplayable).toBeNull();
    expectNoGoogleImages(v);
  });

  it("credits every channel of a collaboration", async () => {
    // The corpus recording's VISIONOS player was refused; play it with a
    // synthetic OK player so `/next`'s collaboration metadata is read.
    const played: RawPlayerResponse = {
      playabilityStatus: { status: "OK" },
      streamingData: { adaptiveFormats: [] },
      videoDetails: { videoId: "efu_T8e_q8Q" },
    };
    const v = await (
      await replayed("catalog-collaboration", { player: played })
    ).video("efu_T8e_q8Q");
    expect(v.collaborators).toHaveLength(8);
    expect(
      v.collaborators?.every((c) => /^UC[\w-]{22}$/.test(c.channelId)),
    ).toBe(true);
    expect(v.channel?.name).toBe(v.collaborators?.[0]?.name);
  });

  it("does not fetch /next when the player is refused for the session", async () => {
    const fetchUrls: string[] = [];
    const catalog = await replayed("catalog-collaboration", { fetchUrls });
    const v = videoDetailSchema.parse(await catalog.video("efu_T8e_q8Q"));
    expect(v.unplayable?.kind).toBe("bot-check");
    expect(fetchUrls).toEqual([]);
  });

  it("does not fetch /next for a wall-served try-again-later refusal", async () => {
    const fetchUrls: string[] = [];
    const wallRefusal: RawPlayerResponse = {
      playabilityStatus: {
        status: "UNPLAYABLE",
        reason: "This content isn't available, try again later.",
      },
    };
    const catalog = await replayed("catalog-video", {
      fetchUrls,
      player: wallRefusal,
    });
    const v = videoDetailSchema.parse(await catalog.video("dQw4w9WgXcQ"));
    expect(v.unplayable?.kind).toBe("unplayable");
    expect(fetchUrls).toEqual([]);
  });

  it("still fetches /next for a video-specific refusal", async () => {
    const fetchUrls: string[] = [];
    const catalog = await replayed("catalog-members-only", { fetchUrls });
    const v = await catalog.video("qiLUvCt3k6g");
    expect(v.unplayable?.kind).toBe("members-only");
    expect(fetchUrls.some((u) => u.includes("/next"))).toBe(true);
  });

  it("keeps a playable primary video when /next never resolves", async () => {
    let nextStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      nextStarted = resolve;
    });
    const fetchUrls: string[] = [];
    const catalog = await replayed("catalog-video", {
      fetchUrls,
      next: "hang",
      onNextStarted: nextStarted,
    });
    vi.useFakeTimers();
    const pending = catalog.video("dQw4w9WgXcQ");
    await started;
    await vi.advanceTimersByTimeAsync(3_000);
    const v = videoDetailSchema.parse(await pending);
    // Primary metadata and playable formats survive; /next-only fields are absent.
    expect(v.title).toMatch(/Never Gonna Give You Up/);
    expect(v.durationSec).toBe(213);
    expect(v.qualities.length).toBeGreaterThan(0);
    expect(v.unplayable).toBeNull();
    expect(v.related).toEqual([]);
    expect("heatmap" in v).toBe(false);
    expect(
      fetchUrls.filter((u) => new URL(u).pathname.endsWith("/next")),
    ).toHaveLength(1);
  });

  it("keeps a playable primary video when /next rejects", async () => {
    const fetchUrls: string[] = [];
    const catalog = await replayed("catalog-video", {
      fetchUrls,
      next: "reject",
    });
    const v = videoDetailSchema.parse(await catalog.video("dQw4w9WgXcQ"));
    expect(v.title).toMatch(/Never Gonna Give You Up/);
    expect(v.qualities.length).toBeGreaterThan(0);
    expect(v.unplayable).toBeNull();
    expect(v.related).toEqual([]);
    expect(
      fetchUrls.filter((u) => new URL(u).pathname.endsWith("/next")),
    ).toHaveLength(1);
  });

  it("reads exact publish date and category from the primary player microformat", async () => {
    const fixture = await readFixture("catalog-video");
    const exchange = fixture.exchanges.find(
      (e) =>
        new URL(e.url).pathname.endsWith("/player") &&
        JSON.stringify(e.requestBody).includes('"VISIONOS"'),
    );
    const raw = structuredClone(exchange?.responseBody as RawPlayerResponse);
    raw.microformat = {
      playerMicroformatRenderer: {
        publishDate: "2009-10-24T23:57:33-07:00",
        uploadDate: "2009-10-24T23:57:33-07:00",
        category: "Music",
      },
    };
    const v = await (await replayed("catalog-video", { player: raw })).video(
      "dQw4w9WgXcQ",
    );
    expect(v.published).toMatchObject({
      at: Date.parse("2009-10-24T23:57:33-07:00"),
      precision: "exact",
      text: "Oct 25, 2009",
    });
    expect(v.category).toBe("Music");
  });

  it("passes the request priority to the player source", async () => {
    const seen: Array<string | undefined> = [];
    const catalog = await replayed("catalog-video", {
      onPlayer: (_id, priority) => seen.push(priority),
    });
    await catalog.video("dQw4w9WgXcQ", "background");
    await catalog.video("dQw4w9WgXcQ");
    expect(seen).toEqual(["background", undefined]);
  });

  it("builds a list summary from /next without asking the player", async () => {
    const fetchUrls: string[] = [];
    const played: string[] = [];
    const catalog = await replayed("catalog-video", {
      fetchUrls,
      onPlayer: (id) => played.push(id),
    });
    const summary = videoSummarySchema.parse(
      await catalog.summary("dQw4w9WgXcQ"),
    );
    expect(summary.videoId).toBe("dQw4w9WgXcQ");
    expect(summary.title).toMatch(/Never Gonna Give You Up/);
    expect(summary.channel?.name).toBe("Rick Astley");
    expect(summary.thumbnails[0]?.url).toMatch(/^\/media\/img\/yti\//);
    expect(summary.published?.text).toBe("Oct 25, 2009");
    expect(played).toEqual([]);
    expect(fetchUrls.some((u) => u.includes("/player"))).toBe(false);
    expect(fetchUrls.some((u) => u.includes("/next"))).toBe(true);
  });

  it("omits a summary when /next has no video metadata", async () => {
    const empty = {
      responseContext: {},
      contents: {
        twoColumnWatchNextResults: { results: {}, secondaryResults: {} },
      },
    };
    const fixture = await readFixture("catalog-video");
    const replay = createReplayFetch(fixture.exchanges);
    const { ctx } = await createCorpusContext(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (new URL(url).pathname.endsWith("/next"))
        return new Response(JSON.stringify(empty), {
          headers: { "content-type": "application/json" },
        });
      return replay(input, init);
    }, undefined);
    const catalog = new Catalog({
      yt: async () => ctx.yt,
      player: () => Promise.reject(new Error("player must not be called")),
    });
    await expect(catalog.summary("dQw4w9WgXcQ")).resolves.toBeUndefined();
  });

  it("maps a channel tab and fetches its next page from the token alone", async () => {
    const catalog = await replayed("catalog-channel");
    const first = channelPageSchema.parse(
      await catalog.channel("UCXuqSBlHAE6Xw-yeJA0Tunw", "videos"),
    );
    expect(first.channel).toMatchObject({
      name: "Linus Tech Tips",
      handle: "@LinusTechTips",
    });
    expect(first.channel?.videoCount?.approximate).toBe(false);
    // The whole description, from the About panel (the header's stops at 160 characters).
    expect(first.channel?.description?.length).toBeGreaterThan(160);
    expect(
      first.channel?.links.some((l) =>
        /^https:\/\/(www\.)?lttstore\.com/.test(l.url),
      ),
    ).toBe(true);
    expect(first.channel?.tabs).toEqual(
      expect.arrayContaining(["videos", "shorts", "streams", "playlists"]),
    );
    expect(
      first.videos.every(
        (v) => v.channel?.channelId === "UCXuqSBlHAE6Xw-yeJA0Tunw",
      ),
    ).toBe(true);
    const second = channelPageSchema.parse(
      await catalog.channel(
        "UCXuqSBlHAE6Xw-yeJA0Tunw",
        "videos",
        first.continuation,
      ),
    );
    expect(second.videos.length).toBeGreaterThan(0);
    expect(second.videos[0]?.videoId).not.toBe(first.videos[0]?.videoId);
    expectNoGoogleImages([first, second]);
  });

  it("maps search results, channels included, and the next page", async () => {
    const catalog = await replayed("catalog-search");
    const first = searchResultSchema.parse(
      await catalog.search("linus tech tips"),
    );
    expect(first.videos.length).toBeGreaterThan(10);
    expect(
      first.channels.find((c) => c.handle === "@LinusTechTips")?.subscribers
        ?.approximate,
    ).toBe(true);
    const second = searchResultSchema.parse(
      await catalog.search("linus tech tips", {
        continuation: first.continuation,
      }),
    );
    expect(second.videos.length).toBeGreaterThan(0);
    expectNoGoogleImages([first, second]);
  });

  it("maps comments and their next page", async () => {
    const catalog = await replayed("catalog-comments");
    const first = commentPageSchema.parse(
      await catalog.comments("dQw4w9WgXcQ", "top"),
    );
    expect(first.comments.length).toBe(20);
    expect(
      first.comments.every(
        (c) => c.text.length > 0 && c.author.name.length > 0,
      ),
    ).toBe(true);
    const second = commentPageSchema.parse(
      await catalog.comments("dQw4w9WgXcQ", "top", first.continuation),
    );
    const ids = new Set(
      [...first.comments, ...second.comments].map((c) => c.commentId),
    );
    expect(ids.size).toBe(40);
  });

  it("maps a playlist with its size and its next page", async () => {
    const catalog = await replayed("catalog-playlist");
    const first = playlistPageSchema.parse(
      await catalog.playlist("UULFX6OQ3DkcsbYNE6H8uQQuVA"),
    );
    expect(first.playlist?.videoCount).toBeGreaterThan(100);
    expect(first.videos).toHaveLength(100);
    const second = playlistPageSchema.parse(
      await catalog.playlist("UULFX6OQ3DkcsbYNE6H8uQQuVA", first.continuation),
    );
    expect(second.videos[0]?.videoId).not.toBe(first.videos[0]?.videoId);
  });

  it("answers a missing tab with an empty page and says which tabs exist", async () => {
    const page = await (await replayed("catalog-no-videos-tab")).channel(
      "UCOP4C_j2HOPFvick2ioJ4EQ",
      "videos",
    );
    expect(page.videos).toEqual([]);
    expect(page.channel?.tabs).toEqual(["shorts", "playlists"]);
  });

  it("gives a live stream a live storyboard", async () => {
    const fixture = await readFixture("catalog-live-video");
    const v = videoDetailSchema.parse(
      await (await replayed("catalog-live-video")).video(
        fixture.resolved.videoId as string,
      ),
    );
    expect(v.live).toBe("live");
    expect(v.storyboard).toMatchObject({ kind: "live" });
    expect(v.storyboard?.templateUrl).toMatch(/^\/media\/img\/yti\/sb\/.*\$M/);
    expect(v.durationSec).toBeUndefined();
  });

  it("gives a VOD a fixed set of storyboard sheets", async () => {
    const v = await (await replayed("catalog-video")).video("dQw4w9WgXcQ");
    expect(v.storyboard).toMatchObject({ kind: "vod" });
    expect(
      v.storyboard?.kind === "vod" && v.storyboard.sheetCount,
    ).toBeGreaterThan(0);
  });

  it("reads chapters from the player bar", async () => {
    const v = await (await replayed("catalog-chapters")).video("cm94WV0ReKg");
    expect(v.chapters).toHaveLength(6);
    expect(v.chapters[0]?.startSec).toBe(0);
    expect(
      v.chapters.every(
        (c, i, all) =>
          c.title.length > 0 &&
          (i === 0 || c.startSec > (all[i - 1]?.startSec ?? 0)),
      ),
    ).toBe(true);
    expectNoGoogleImages(v);
  });

  it("reads the Most replayed heatmap from the page's heat markers", async () => {
    const v = videoDetailSchema.parse(
      await (await replayed("catalog-video")).video("dQw4w9WgXcQ"),
    );
    expect(v.heatmap?.bucketMs).toBe(2140);
    expect(v.heatmap?.intensities).toHaveLength(100);
    expect(v.heatmap?.intensities[0]).toBe(1);
    expect(v.heatmap?.intensities[1]).toBe(0.423);
    // 100 buckets cover the 213-second video (YouTube rounds them up a little).
    const coveredMs =
      (v.heatmap?.bucketMs ?? 0) * (v.heatmap?.intensities.length ?? 0);
    expect(Math.abs(coveredMs - (v.durationSec ?? 0) * 1000)).toBeLessThan(
      2000,
    );
  });

  it("has no heatmap where YouTube sends none", async () => {
    const v = await (await replayed("catalog-chapters")).video("cm94WV0ReKg");
    expect(v.heatmap).toBeUndefined();
    expect("heatmap" in v).toBe(false);
  });

  it("says a members-only video is members-only", async () => {
    const v = await (await replayed("catalog-members-only")).video(
      "qiLUvCt3k6g",
    );
    expect(v.unplayable?.kind).toBe("members-only");
    expect(v.membersOnly).toBe(true);
  });

  it("maps YouTube's Live page", async () => {
    const { videos } = await (await replayed("catalog-live")).live();
    expect(videos.some((v) => v.live === "live")).toBe(true);
    expect(
      videos
        .filter((v) => v.live === "live")
        .every((v) => v.durationSec === undefined && v.views === undefined),
    ).toBe(true);
  });
});

describe("decodeSuggestions", () => {
  it("reads the charset the response declares", () => {
    const latin1 = new Uint8Array([0x73, 0x6d, 0xe5, 0x6c]).buffer; // "smål" in ISO-8859-1
    expect(
      decodeSuggestions(latin1, "text/javascript; charset=ISO-8859-1"),
    ).toBe("smål");
    const utf8 = new TextEncoder().encode("slagsmål").buffer as ArrayBuffer;
    expect(decodeSuggestions(utf8, "text/javascript; charset=UTF-8")).toBe(
      "slagsmål",
    );
    expect(decodeSuggestions(utf8, null)).toBe("slagsmål");
    expect(decodeSuggestions(utf8, "text/plain; charset=bogus")).toBe(
      "slagsmål",
    );
  });
});

describe("heatmapOf", () => {
  const heatmap = (
    markers: Array<{ start: number; duration: number; score: number }>,
  ) =>
    new YTNodes.Heatmap({
      heatMarkers: markers.map((m) => ({
        HeatMarker: {
          startMillis: String(m.start),
          durationMillis: String(m.duration),
          intensityScoreNormalized: m.score,
        },
      })),
      heatMarkersDecorations: [],
    });

  it("orders even buckets and clamps their scores", () => {
    expect(
      heatmapOf(
        heatmap([
          { start: 1000, duration: 1000, score: 1.2 },
          { start: 0, duration: 1000, score: 0.12345 },
        ]),
      ),
    ).toEqual({ heatmap: { bucketMs: 1000, intensities: [0.123, 1] } });
  });

  it("leaves out markers that are missing or do not tile the video", () => {
    expect(heatmapOf(null)).toEqual({});
    expect(heatmapOf(heatmap([]))).toEqual({});
    expect(
      heatmapOf(
        heatmap([
          { start: 0, duration: 1000, score: 1 },
          { start: 5000, duration: 1000, score: 1 },
        ]),
      ),
    ).toEqual({});
  });
});
