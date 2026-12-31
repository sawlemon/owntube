import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CatalogNotCachedError,
  fetchChannelPage,
  fetchRelatedVideos,
  fetchVideoDetail,
  fetchVideoSummaries,
  fetchVideoTopics,
  resolveChannelId,
} from "@/server/catalog";
import { fetchShortsFeed } from "@/server/catalog/shorts";
import { UpstreamLiveUpcomingError } from "@/server/errors/upstream-live-upcoming";
import { UpstreamUnavailableError } from "@/server/errors/upstream-unavailable";
import { UpstreamVideoUnavailableError } from "@/server/errors/upstream-video-unavailable";

const UC = "UCuAXFkgsw1L7xaCfnd5JJOw";

const summary = (videoId: string, o: Record<string, unknown> = {}) => ({
  videoId,
  title: videoId,
  thumbnails: [],
  live: "none",
  isShort: false,
  ...o,
});

/** Answers gateway requests by path; records what was asked. */
function gateway(route: (url: URL) => { status?: number; body: unknown }) {
  const asked: URL[] = [];
  vi.mocked(fetch).mockImplementation(async (input) => {
    const url = new URL(String(input));
    asked.push(url);
    const { status = 200, body } = route(url);
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  });
  return asked;
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("fetch not mocked"))),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("catalog", () => {
  it("asks for summaries in batches of 100", async () => {
    const ids = Array.from(
      { length: 150 },
      (_, i) => `v${String(i).padStart(10, "0")}`,
    );
    const asked = gateway((url) => ({
      body: {
        videos: (url.searchParams.get("ids") ?? "")
          .split(",")
          .map((id) => summary(id)),
      },
    }));
    const out = await fetchVideoSummaries(ids, { cache: "only" });
    expect(out.size).toBe(150);
    expect(asked).toHaveLength(2);
    expect(asked[0]?.searchParams.get("cache")).toBe("only");
  });

  it("leaves members-only uploads out of channel pages", async () => {
    gateway(() => ({
      body: {
        videos: [
          summary("public00000"),
          summary("members0000", { membersOnly: true }),
        ],
        playlists: [],
      },
    }));
    const page = await fetchChannelPage({ channelId: UC });
    expect(page.videos.map((v) => v.videoId)).toEqual(["public00000"]);
  });

  it("turns a cache-only miss and a gateway failure into typed errors", async () => {
    gateway((url) =>
      url.searchParams.get("cache") === "only"
        ? { status: 404, body: { error: "not cached" } }
        : { status: 502, body: { error: "upstream", reason: "bot check" } },
    );
    await expect(
      fetchChannelPage({ channelId: UC }, { cache: "only" }),
    ).rejects.toBeInstanceOf(CatalogNotCachedError);
    const outage = await fetchChannelPage({ channelId: UC }).catch((e) => e);
    expect(outage).toBeInstanceOf(UpstreamUnavailableError);
    expect(outage.kind).toBe("outage");
  });

  it("reports an upcoming stream with its start time", async () => {
    gateway(() => ({
      body: {
        ...summary("dQw4w9WgXcQ", {
          live: "upcoming",
          startsAt: 2_000_000_000_000,
        }),
        description: "",
        keywords: [],
        captions: [],
        chapters: [],
        related: [],
        unplayable: { kind: "upcoming", reason: "Premieres soon" },
      },
    }));
    const error = await fetchVideoDetail({ videoId: "dQw4w9WgXcQ" }).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(UpstreamLiveUpcomingError);
    expect(error.premiereTimestamp).toBe(2_000_000_000);
  });

  it("keeps an ambiguous try-again-later unplayable neutral, not a refusal", async () => {
    gateway(() => ({
      body: {
        ...summary("jNQXAC9IVRw"),
        description: "",
        keywords: [],
        captions: [],
        chapters: [],
        related: [],
        unplayable: {
          kind: "unplayable",
          reason: "This content isn't available, try again later.",
        },
      },
    }));
    const generic = await fetchVideoDetail({ videoId: "jNQXAC9IVRw" }).catch(
      (e) => e,
    );
    expect(generic).toBeInstanceOf(UpstreamUnavailableError);
    expect(generic.kind).toBe("unplayable");
    expect(generic.message).toContain(
      "YouTube isn't playing this video right now.",
    );
    expect(generic.message).not.toContain("refusing OwnTube");
    expect(generic.message).toContain(
      "This content isn't available, try again later.",
    );
  });

  it("keeps an evidenced rate-limit unplayable as an explicit refusal", async () => {
    gateway(() => ({
      body: {
        ...summary("ratelimit01"),
        description: "",
        keywords: [],
        captions: [],
        chapters: [],
        related: [],
        unplayable: {
          kind: "unplayable",
          reason: "YouTube rate limited OwnTube (HTTP 429); try again later.",
        },
      },
    }));
    const refusal = await fetchVideoDetail({ videoId: "ratelimit01" }).catch(
      (e) => e,
    );
    expect(refusal).toBeInstanceOf(UpstreamUnavailableError);
    expect(refusal.kind).toBe("refusal");
    expect(refusal.message).toContain("refusing OwnTube");
  });

  it("keeps per-video unplayable reasons in the ordinary unavailable state", async () => {
    for (const reason of [
      "This video is not available",
      "It was blocked due to the claimed content by Believe Music.",
      "This video is private",
    ]) {
      gateway(() => ({
        body: {
          ...summary("ordinary001"),
          description: "",
          keywords: [],
          captions: [],
          chapters: [],
          related: [],
          unplayable: { kind: "unplayable", reason },
        },
      }));
      const unavailable = await fetchVideoDetail({
        videoId: "ordinary001",
      }).catch((e) => e);
      expect(unavailable).toBeInstanceOf(UpstreamVideoUnavailableError);
      expect(unavailable.reason).toBe(reason);
    }
  });

  it("marks a bot-check playability refusal as an explicit refusal", async () => {
    gateway(() => ({
      body: {
        ...summary("botcheck001"),
        description: "",
        keywords: [],
        captions: [],
        chapters: [],
        related: [],
        unplayable: {
          kind: "bot-check",
          reason: "Sign in to confirm you're not a bot",
        },
      },
    }));
    const refusal = await fetchVideoDetail({ videoId: "botcheck001" }).catch(
      (e) => e,
    );
    expect(refusal).toBeInstanceOf(UpstreamUnavailableError);
    expect(refusal.kind).toBe("refusal");
  });

  it("carries YouTube's chapter list, in order, when it has two or more", async () => {
    const body = (chapters: unknown[]) => ({
      ...summary("-2FuslJJ87M"),
      description: "",
      keywords: [],
      captions: [],
      chapters,
      related: [],
      unplayable: null,
    });
    gateway(() => ({
      body: body([
        { title: "Hostile encounters", startSec: 63.9, thumbnails: [] },
        { title: "Starting out", startSec: 0, thumbnails: [] },
      ]),
    }));
    const detail = await fetchVideoDetail({ videoId: "-2FuslJJ87M" });
    expect(detail.chapters).toEqual([
      { startSeconds: 0, title: "Starting out" },
      { startSeconds: 63.9, title: "Hostile encounters" },
    ]);
    gateway(() => ({
      body: body([{ title: "Only one", startSec: 0, thumbnails: [] }]),
    }));
    expect(
      (await fetchVideoDetail({ videoId: "-2FuslJJ87M" })).chapters,
    ).toBeUndefined();
  });

  it("keeps the tags of a video blocked by a copyright claim", async () => {
    const detail = (keywords: string[]) => ({
      ...summary("KJwsFI1i8Eg"),
      description: "",
      keywords,
      captions: [],
      chapters: [],
      related: [],
      unplayable: {
        kind: "unplayable",
        reason: "It was blocked due to the claimed content by Believe Music.",
      },
    });
    gateway(() => ({ body: detail(["anirudh", "film song"]) }));
    expect(await fetchVideoTopics("KJwsFI1i8Eg")).toEqual({
      tags: ["anirudh", "film song"],
      category: undefined,
    });
    // No description, but the reason is a per-video claim, not a client
    // refusal: topics stay best-effort instead of throwing a refusal.
    gateway(() => ({ body: detail([]) }));
    await expect(fetchVideoTopics("KJwsFI1i8Eg")).resolves.toEqual({
      tags: [],
      category: undefined,
    });
  });

  it("sends detail priority and keeps cache-only with priority", async () => {
    const detailBody = {
      ...summary("dQw4w9WgXcQ"),
      description: "",
      keywords: [],
      captions: [],
      chapters: [],
      related: [],
      unplayable: null,
    };
    const asked = gateway(() => ({ body: detailBody }));
    await fetchVideoDetail(
      { videoId: "dQw4w9WgXcQ" },
      { priority: "background" },
    );
    expect(asked[0]?.searchParams.get("priority")).toBe("background");
    expect(asked[0]?.searchParams.get("cache")).toBeNull();

    await fetchVideoDetail(
      { videoId: "dQw4w9WgXcQ", cacheOnly: true },
      { priority: "background" },
    );
    expect(asked[1]?.searchParams.get("cache")).toBe("only");
    expect(asked[1]?.searchParams.get("priority")).toBe("background");
  });

  it("passes cache and priority through related-video reads", async () => {
    const asked = gateway(() => ({
      body: {
        ...summary("seed0000001"),
        description: "",
        keywords: [],
        captions: [],
        chapters: [],
        related: [],
        unplayable: null,
      },
    }));
    await fetchRelatedVideos({ videoId: "seed0000001" }, 5, {
      cache: "only",
      priority: "background",
    });
    expect(asked[0]?.searchParams.get("cache")).toBe("only");
    expect(asked[0]?.searchParams.get("priority")).toBe("background");
  });

  it("sends background priority for topic lookups", async () => {
    const asked = gateway(() => ({
      body: {
        ...summary("topic000001"),
        description: "",
        keywords: ["tag"],
        captions: [],
        chapters: [],
        related: [],
        unplayable: null,
      },
    }));
    await fetchVideoTopics("topic000001", { priority: "background" });
    expect(asked[0]?.searchParams.get("priority")).toBe("background");
  });

  it("resolves a handle to a channel id", async () => {
    const asked = gateway(() => ({ body: { channelId: UC } }));
    expect(await resolveChannelId("%40LinusTechTips")).toBe(UC);
    expect(asked[0]?.searchParams.get("url")).toBe(
      "https://www.youtube.com/@LinusTechTips",
    );
    expect(await resolveChannelId(UC)).toBe(UC);
    expect(asked).toHaveLength(1);
  });
});

describe("fetchShortsFeed", () => {
  it("keeps only Shorts and pages on with #shorts continuations", async () => {
    const asked = gateway((url) => ({
      body: {
        videos: [
          summary(`s-${url.searchParams.get("q")}`.slice(0, 11), {
            isShort: true,
          }),
          summary("longvideo00"),
        ],
        channels: [],
        playlists: [],
        continuation: "NEXT",
      },
    }));
    const first = await fetchShortsFeed({
      region: "NL",
      limit: 2,
      discoveryQueries: ["cats"],
    });
    expect(first.videos.every((v) => v.isShort)).toBe(true);
    expect(first.continuation).toBe("s:NEXT");
    await fetchShortsFeed({ region: "NL", continuation: "s:NEXT" });
    const last = asked.at(-1);
    expect(last?.searchParams.get("q")).toBe("#shorts");
    expect(last?.searchParams.get("continuation")).toBe("NEXT");
  });
});
