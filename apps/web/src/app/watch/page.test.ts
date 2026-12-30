import type { ReactElement, ReactNode } from "react";
import { isValidElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VideoDetail } from "@/server/catalog/types";
import { RateLimitExceededError } from "@/server/errors/rate-limit-exceeded";
import { UpstreamUnavailableError } from "@/server/errors/upstream-unavailable";
import {
  SIGN_IN_REQUIRED_REASON,
  UpstreamVideoUnavailableError,
} from "@/server/errors/upstream-video-unavailable";

const trpcPrefetch = vi.hoisted(() => ({
  createTRPCContext: vi.fn(async () => ({})),
  createServerSideHelpers: vi.fn(() => ({
    video: { comments: { prefetchInfinite: vi.fn(async () => {}) } },
    dehydrate: () => ({}),
  })),
}));

const reactCache = vi.hoisted(() => {
  const stores = new Map<unknown, Map<string, unknown>>();
  return {
    reset() {
      stores.clear();
    },
    wrap: <TArgs extends unknown[], TResult>(
      fn: (...args: TArgs) => TResult,
    ) => {
      return (...args: TArgs): TResult => {
        let store = stores.get(fn);
        if (!store) {
          store = new Map();
          stores.set(fn, store);
        }
        const key = String(args[0]);
        if (store.has(key)) return store.get(key) as TResult;
        const value = fn(...args);
        store.set(key, value);
        return value;
      };
    },
  };
});

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    cache: <TArgs extends unknown[], TResult>(
      fn: (...args: TArgs) => TResult,
    ) => reactCache.wrap(fn),
  };
});

vi.mock("next/cache", () => ({ unstable_noStore: () => {} }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/server/auth", () => ({ auth: async () => null }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/catalog", () => ({
  fetchVideoDetail: vi.fn(),
  fetchLiveVideos: vi.fn(),
}));
vi.mock("@/server/recommendation/engine", () => ({
  getRecommendations: vi.fn(),
}));
vi.mock("@/server/history/watch-resume", () => ({
  getWatchResumeSeconds: () => null,
  isVideoWatched: () => false,
}));
vi.mock("@/server/settings/profile", () => ({
  getUserSettings: () => null,
  normalizeTrendingRegionStored: () => "US",
  withoutBlockedChannels: (videos: unknown[]) => videos,
}));
vi.mock("@/server/trpc/context", () => ({
  createTRPCContext: trpcPrefetch.createTRPCContext,
}));
vi.mock("@/server/trpc/root", () => ({ appRouter: {} }));
vi.mock("@trpc/react-query/server", () => ({
  createServerSideHelpers: trpcPrefetch.createServerSideHelpers,
}));

import { WatchCommentsSection } from "@/components/watch/watch-comments-section";
import { fetchLiveVideos, fetchVideoDetail } from "@/server/catalog";
import WatchPage, { generateMetadata } from "./page";

const VIDEO_ID = "dQw4w9WgXcQ";

function videoDetail(overrides: Partial<VideoDetail> = {}): VideoDetail {
  return {
    videoId: VIDEO_ID,
    title: "A test video",
    description: "Description",
    channelId: "UCuAXFkgsw1L7xaCfnd5JJOw",
    channelName: "Test channel",
    relatedVideos: [],
    durationSeconds: 213,
    isLive: false,
    isUpcoming: false,
    isShort: false,
    captions: [],
    playback: {
      dash: "/media/video.mpd",
      hls: "/media/video.m3u8",
      expiresAt: 4_000_000_000,
    },
    ...overrides,
  };
}

function feedVideo(videoId: string, title: string) {
  return {
    videoId,
    title,
    channelName: "Test channel",
  };
}

type ElementProps = Record<string, unknown>;

function isElement(node: unknown): node is ReactElement<ElementProps> {
  return isValidElement(node);
}

function collectElements(
  node: ReactNode | unknown,
  out: ReactElement<ElementProps>[] = [],
): ReactElement<ElementProps>[] {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
    return out;
  }
  if (!isElement(node)) return out;
  out.push(node);
  for (const value of Object.values(node.props)) {
    if (isElement(value) || Array.isArray(value)) collectElements(value, out);
  }
  return out;
}

function findPlayer(tree: ReactNode) {
  return collectElements(tree).find(
    (el) =>
      typeof el.props.payload === "object" &&
      el.props.payload !== null &&
      "src" in el.props.payload &&
      el.props.videoId === VIDEO_ID &&
      typeof el.props.title === "string",
  );
}

function findUnavailable(tree: ReactNode) {
  return collectElements(tree).find(
    (el) =>
      typeof el.props.message === "string" &&
      (el.props.blocked === true || el.props.watchHref !== undefined),
  );
}

async function renderWatchPage(searchParams: Record<string, string> = {}) {
  return WatchPage({ searchParams: Promise.resolve(searchParams) });
}

beforeEach(() => {
  reactCache.reset();
  trpcPrefetch.createTRPCContext.mockClear();
  trpcPrefetch.createServerSideHelpers.mockClear();
  vi.mocked(fetchVideoDetail).mockReset();
  vi.mocked(fetchLiveVideos).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Watch page detail and optional fallback", () => {
  it("shares one normal detail read between metadata and the page", async () => {
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    vi.mocked(fetchLiveVideos).mockResolvedValue({
      videos: [feedVideo("fallback001", "Fallback")],
    });

    const metadata = await generateMetadata({
      searchParams: Promise.resolve({ v: VIDEO_ID }),
    });
    const tree = await renderWatchPage({ v: VIDEO_ID });

    expect(metadata.title).toBe("A test video");
    expect(fetchVideoDetail).toHaveBeenCalledTimes(1);
    expect(fetchVideoDetail).toHaveBeenCalledWith({ videoId: VIDEO_ID });
    expect(findPlayer(tree)).toBeDefined();
  });

  it("renders detail without waiting on a server-side comments seed", async () => {
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    vi.mocked(fetchLiveVideos).mockResolvedValue({ videos: [] });

    const tree = await renderWatchPage({ v: VIDEO_ID });

    expect(findPlayer(tree)).toBeDefined();
    expect(
      collectElements(tree).some((el) => el.type === WatchCommentsSection),
    ).toBe(true);
    expect(trpcPrefetch.createTRPCContext).not.toHaveBeenCalled();
    expect(trpcPrefetch.createServerSideHelpers).not.toHaveBeenCalled();
  });

  it("renders playable primary detail while the feed fallback never resolves", async () => {
    let fallbackStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      fallbackStarted = resolve;
    });
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    vi.mocked(fetchLiveVideos).mockImplementation(() => {
      fallbackStarted();
      return new Promise<never>(() => {});
    });

    vi.useFakeTimers();
    const pending = renderWatchPage({ v: VIDEO_ID });
    await started;
    await vi.advanceTimersByTimeAsync(3_000);
    const tree = await pending;

    const player = findPlayer(tree);
    expect(player).toBeDefined();
    expect(player?.props.payload).toMatchObject({ src: "/media/video.m3u8" });
    expect(player?.props.upNext).toBeNull();
  });

  it("keeps playable detail when the feed fallback rejects", async () => {
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    vi.mocked(fetchLiveVideos).mockRejectedValue(new Error("feed unavailable"));

    const tree = await renderWatchPage({ v: VIDEO_ID });

    const player = findPlayer(tree);
    expect(player).toBeDefined();
    expect(player?.props.payload).toMatchObject({ src: "/media/video.m3u8" });
    expect(player?.props.upNext).toBeNull();
  });

  it("preserves the feed fallback sidebar and up-next when it resolves", async () => {
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    vi.mocked(fetchLiveVideos).mockResolvedValue({
      videos: [
        feedVideo(VIDEO_ID, "Current video"),
        feedVideo("fallback001", "Fallback one"),
      ],
    });

    const tree = await renderWatchPage({ v: VIDEO_ID });

    const player = findPlayer(tree);
    expect(player?.props.upNext).toEqual({
      href: "/watch?v=fallback001",
      title: "Fallback one",
    });
    expect(
      collectElements(tree).some(
        (el) =>
          el.props.videoId === "fallback001" &&
          typeof el.props.title === "string",
      ),
    ).toBe(true);
  });
});

describe("Watch page upstream outcome handling", () => {
  it("renders an explicit refusal without throwing to the auto-retrying boundary", async () => {
    vi.mocked(fetchVideoDetail).mockRejectedValue(
      new UpstreamUnavailableError(
        "YouTube is checking OwnTube for bots right now. Try again in a while.",
        "refusal",
      ),
    );
    vi.mocked(fetchLiveVideos).mockResolvedValue({ videos: [] });

    const tree = await renderWatchPage({ v: VIDEO_ID });
    const unavailable = findUnavailable(tree);

    expect(unavailable?.props.title).toBe("Blocked by YouTube");
    expect(unavailable?.props.blocked).toBe(true);
    expect(unavailable?.props.watchHref).toBe(
      `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    );
    expect(unavailable?.props.message).toBe(
      "YouTube is checking OwnTube for bots right now. Try again in a while.",
    );
    expect(fetchVideoDetail).toHaveBeenCalledTimes(1);
    expect(fetchLiveVideos).not.toHaveBeenCalled();
    expect(trpcPrefetch.createTRPCContext).not.toHaveBeenCalled();
    expect(trpcPrefetch.createServerSideHelpers).not.toHaveBeenCalled();
  });

  it("renders rate-limit refusal as a blocked Watch outcome", async () => {
    vi.mocked(fetchVideoDetail).mockRejectedValue(new RateLimitExceededError());
    vi.mocked(fetchLiveVideos).mockResolvedValue({ videos: [] });

    const tree = await renderWatchPage({ v: VIDEO_ID });
    const unavailable = findUnavailable(tree);

    expect(unavailable?.props.blocked).toBe(true);
    expect(unavailable?.props.message).toBe(
      "YouTube is rate-limiting OwnTube right now. Try again in a while.",
    );
    expect(fetchVideoDetail).toHaveBeenCalledTimes(1);
    expect(fetchLiveVideos).not.toHaveBeenCalled();
    expect(trpcPrefetch.createTRPCContext).not.toHaveBeenCalled();
    expect(trpcPrefetch.createServerSideHelpers).not.toHaveBeenCalled();
  });

  it("keeps sign-in as the existing video-specific unavailable state", async () => {
    vi.mocked(fetchVideoDetail).mockRejectedValue(
      new UpstreamVideoUnavailableError(SIGN_IN_REQUIRED_REASON, VIDEO_ID),
    );
    vi.mocked(fetchLiveVideos).mockResolvedValue({ videos: [] });

    const tree = await renderWatchPage({ v: VIDEO_ID });
    const unavailable = findUnavailable(tree);

    expect(unavailable?.props.title).toBe("Video unavailable");
    expect(unavailable?.props.message).toBe(SIGN_IN_REQUIRED_REASON);
    expect(unavailable?.props.blocked).toBeUndefined();
    expect(unavailable?.props.watchHref).toBe(
      `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    );
    expect(fetchLiveVideos).not.toHaveBeenCalled();
    expect(trpcPrefetch.createTRPCContext).not.toHaveBeenCalled();
    expect(trpcPrefetch.createServerSideHelpers).not.toHaveBeenCalled();
  });

  it("still throws ambiguous transport failures to the existing error boundary", async () => {
    const outage = new UpstreamUnavailableError(
      "YouTube is unavailable right now. Try again later.",
    );
    vi.mocked(fetchVideoDetail).mockRejectedValue(outage);

    await expect(renderWatchPage({ v: VIDEO_ID })).rejects.toBe(outage);
  });
});
