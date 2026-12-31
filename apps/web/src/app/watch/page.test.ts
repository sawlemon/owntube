import type { ReactElement, ReactNode } from "react";
import { isValidElement, Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VideoDetail } from "@/server/catalog/types";
import { RateLimitExceededError } from "@/server/errors/rate-limit-exceeded";
import { UpstreamUnavailableError } from "@/server/errors/upstream-unavailable";
import {
  SIGN_IN_REQUIRED_REASON,
  UpstreamVideoUnavailableError,
} from "@/server/errors/upstream-video-unavailable";

const authState = vi.hoisted(() => ({
  session: null as { user?: { id: string } } | null,
}));

const headerState = vi.hoisted(() => ({ userAgent: "" }));
const blockedChannelsState = vi.hoisted(() => ({ channels: [] as string[] }));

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
  headers: async () =>
    new Headers(
      headerState.userAgent ? { "user-agent": headerState.userAgent } : {},
    ),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/server/auth", () => ({ auth: async () => authState.session }));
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
  getUserSettings: () => ({ trendingRegion: "US" }),
  normalizeTrendingRegionStored: () => "US",
  withoutBlockedChannels: (
    videos: Array<{ channelId?: string | null }>,
  ): typeof videos =>
    videos.filter(
      (v) =>
        !(v.channelId && blockedChannelsState.channels.includes(v.channelId)),
    ),
}));
vi.mock("@/server/trpc/context", () => ({
  createTRPCContext: trpcPrefetch.createTRPCContext,
}));
vi.mock("@/server/trpc/root", () => ({ appRouter: {} }));
vi.mock("@trpc/react-query/server", () => ({
  createServerSideHelpers: trpcPrefetch.createServerSideHelpers,
}));

import { WatchCommentsSection } from "@/components/watch/watch-comments-section";
import {
  WatchLateSidebar,
  WatchRelatedCards,
  type WatchSidebarFallback,
} from "@/components/watch/watch-related-sidebar";
import { fetchLiveVideos, fetchVideoDetail } from "@/server/catalog";
import type { UnifiedVideo } from "@/server/catalog/types";
import { getRecommendations } from "@/server/recommendation/engine";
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderWatchPage(searchParams: Record<string, string> = {}) {
  return WatchPage({ searchParams: Promise.resolve(searchParams) });
}

function findLateSidebar(tree: ReactNode) {
  const elements = collectElements(tree);
  const suspense = elements.find((el) => el.type === Suspense);
  const lateSidebar = collectElements(suspense?.props.children).find(
    (el) => el.type === WatchLateSidebar,
  );
  const data = lateSidebar?.props.data;
  return {
    suspense,
    lateSidebar,
    data:
      data instanceof Promise ? (data as Promise<WatchSidebarFallback>) : null,
  };
}

function relatedVideosOf(
  elements: ReactElement<ElementProps>[],
): UnifiedVideo[] {
  const related = elements.find((el) => el.type === WatchRelatedCards);
  return (related?.props.videos as UnifiedVideo[] | undefined) ?? [];
}

async function renderLateSidebarData(data: Promise<WatchSidebarFallback>) {
  const { videos, fromFeed } = await data;
  const element = await WatchLateSidebar({
    data: Promise.resolve({ videos, fromFeed }),
  });
  return collectElements(element);
}

beforeEach(() => {
  authState.session = null;
  headerState.userAgent = "";
  blockedChannelsState.channels = [];
  reactCache.reset();
  trpcPrefetch.createTRPCContext.mockClear();
  trpcPrefetch.createServerSideHelpers.mockClear();
  vi.mocked(fetchVideoDetail).mockReset();
  vi.mocked(fetchLiveVideos).mockReset();
  vi.mocked(getRecommendations).mockReset();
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

  it("returns the player before a pending fallback and resolves one fallback later under Suspense", async () => {
    vi.useFakeTimers();
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    const fallback = deferred<Awaited<ReturnType<typeof fetchLiveVideos>>>();
    vi.mocked(fetchLiveVideos).mockImplementation(() => fallback.promise);

    let settled = false;
    const pending = renderWatchPage({ v: VIDEO_ID }).then((tree) => {
      settled = true;
      return tree;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
    const tree = await pending;

    const player = findPlayer(tree);
    expect(player).toBeDefined();
    expect(player?.props.payload).toMatchObject({ src: "/media/video.m3u8" });
    expect(player?.props.upNext).toBeNull();
    const late = findLateSidebar(tree);
    expect(late.suspense).toBeDefined();
    expect(late.lateSidebar).toBeDefined();
    expect(late.data).toBeInstanceOf(Promise);
    expect(fetchLiveVideos).toHaveBeenCalledTimes(1);
    const lateUpNext = player?.props.lateUpNext as
      | Promise<{ href: string; title: string } | null>
      | undefined;
    expect(lateUpNext).toBeInstanceOf(Promise);

    fallback.resolve({
      videos: [
        feedVideo(VIDEO_ID, "Current video"),
        feedVideo("fallback001", "Fallback one"),
      ],
    });
    await expect(lateUpNext).resolves.toEqual({
      href: "/watch?v=fallback001",
      title: "Fallback one",
    });
    const elements = await renderLateSidebarData(
      late.data as Promise<WatchSidebarFallback>,
    );
    expect(fetchLiveVideos).toHaveBeenCalledTimes(1);
    expect(
      elements.some(
        (el) => el.type === "h2" && el.props.children === "From your feed",
      ),
    ).toBe(true);
    expect(relatedVideosOf(elements)).toEqual([
      expect.objectContaining({
        videoId: "fallback001",
        title: "Fallback one",
      }),
    ]);
  });

  it("keeps the 3s fallback bound off the player and shows its empty late state", async () => {
    vi.useFakeTimers();
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    vi.mocked(fetchLiveVideos).mockImplementation(
      () => new Promise<never>(() => {}),
    );

    let settled = false;
    const pending = renderWatchPage({ v: VIDEO_ID }).then((tree) => {
      settled = true;
      return tree;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
    const tree = await pending;
    const late = findLateSidebar(tree);
    const lateUpNext = findPlayer(tree)?.props.lateUpNext as Promise<unknown>;

    await vi.advanceTimersByTimeAsync(3_000);
    await expect(lateUpNext).resolves.toBeNull();
    const elements = await renderLateSidebarData(
      late.data as Promise<WatchSidebarFallback>,
    );
    expect(fetchLiveVideos).toHaveBeenCalledTimes(1);
    expect(
      elements.some(
        (el) => el.type === "h2" && el.props.children === "More to watch",
      ),
    ).toBe(true);
    expect(relatedVideosOf(elements)).toEqual([]);
  });

  it("keeps playable detail when the feed fallback rejects", async () => {
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    vi.mocked(fetchLiveVideos).mockRejectedValue(new Error("feed unavailable"));

    const tree = await renderWatchPage({ v: VIDEO_ID });

    const player = findPlayer(tree);
    expect(player).toBeDefined();
    expect(player?.props.payload).toMatchObject({ src: "/media/video.m3u8" });
    expect(player?.props.upNext).toBeNull();
    const late = findLateSidebar(tree);
    await expect(late.data).resolves.toEqual({ videos: [], fromFeed: false });
    await expect(player?.props.lateUpNext).resolves.toBeNull();
    expect(fetchLiveVideos).toHaveBeenCalledTimes(1);
  });

  it("uses the signed-in recommendations fallback once when auth is present", async () => {
    authState.session = { user: { id: "7" } };
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    vi.mocked(getRecommendations).mockResolvedValue({
      videos: [
        feedVideo(VIDEO_ID, "Current video"),
        feedVideo("reco0000001", "Recommended one"),
      ],
      coldStart: false,
      hasMore: false,
      personalizedPageCount: 1,
    });

    const tree = await renderWatchPage({ v: VIDEO_ID });

    expect(fetchLiveVideos).not.toHaveBeenCalled();
    expect(getRecommendations).toHaveBeenCalledTimes(1);
    const player = findPlayer(tree);
    expect(player?.props.upNext).toBeNull();
    await expect(player?.props.lateUpNext).resolves.toEqual({
      href: "/watch?v=reco0000001",
      title: "Recommended one",
    });
    const late = findLateSidebar(tree);
    await expect(late.data).resolves.toMatchObject({ fromFeed: true });
    expect(fetchLiveVideos).not.toHaveBeenCalled();
    expect(getRecommendations).toHaveBeenCalledTimes(1);
  });

  it("skips the fallback when the native side panel hides related videos", async () => {
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    vi.mocked(fetchLiveVideos).mockImplementation(
      () => new Promise<never>(() => {}),
    );

    const tree = await renderWatchPage({ v: VIDEO_ID, panel: "side" });

    expect(findPlayer(tree)).toBeDefined();
    expect(findLateSidebar(tree).suspense).toBeUndefined();
    expect(fetchLiveVideos).not.toHaveBeenCalled();
    expect(getRecommendations).not.toHaveBeenCalled();
  });

  it("passes no late Up next promise to the native app player", async () => {
    headerState.userAgent = "OwnTubeApp/3";
    vi.mocked(fetchVideoDetail).mockResolvedValue(videoDetail());
    const fallback = deferred<Awaited<ReturnType<typeof fetchLiveVideos>>>();
    vi.mocked(fetchLiveVideos).mockImplementation(() => fallback.promise);

    const tree = await renderWatchPage({ v: VIDEO_ID });

    const player = findPlayer(tree);
    expect(player?.props.nativeApp).toBe(true);
    expect(player?.props.lateUpNext).toBeUndefined();
    expect(fetchLiveVideos).toHaveBeenCalledTimes(1);
    const late = findLateSidebar(tree);
    expect(late.suspense).toBeDefined();

    fallback.resolve({
      videos: [feedVideo("fallback001", "Fallback one")],
    });
    const elements = await renderLateSidebarData(
      late.data as Promise<WatchSidebarFallback>,
    );
    expect(relatedVideosOf(elements)).toEqual([
      expect.objectContaining({ videoId: "fallback001" }),
    ]);
  });

  it("keeps blocked-channel filtering on immediate related videos", async () => {
    blockedChannelsState.channels = ["UCblocked00000000000"];
    vi.mocked(fetchVideoDetail).mockResolvedValue(
      videoDetail({
        relatedVideos: [
          {
            videoId: "blocked0001",
            title: "Blocked video",
            channelId: "UCblocked00000000000",
          },
          {
            videoId: "allowed0001",
            title: "Allowed video",
            channelId: "UCallowed00000000000",
          },
        ],
      }),
    );

    const tree = await renderWatchPage({ v: VIDEO_ID });

    expect(findLateSidebar(tree).suspense).toBeUndefined();
    expect(fetchLiveVideos).not.toHaveBeenCalled();
    const elements = collectElements(tree);
    expect(relatedVideosOf(elements)).toEqual([
      expect.objectContaining({ videoId: "allowed0001" }),
    ]);
    expect(
      relatedVideosOf(elements).some((v) => v.videoId === "blocked0001"),
    ).toBe(false);
    expect(findPlayer(tree)?.props.upNext).toEqual({
      href: "/watch?v=allowed0001",
      title: "Allowed video",
    });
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
    expect(findLateSidebar(tree).suspense).toBeUndefined();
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
    expect(findLateSidebar(tree).suspense).toBeUndefined();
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
    expect(findLateSidebar(tree).suspense).toBeUndefined();
    expect(trpcPrefetch.createTRPCContext).not.toHaveBeenCalled();
    expect(trpcPrefetch.createServerSideHelpers).not.toHaveBeenCalled();
  });

  it("renders a generic unplayable terminally without claiming a block", async () => {
    vi.mocked(fetchVideoDetail).mockRejectedValue(
      new UpstreamUnavailableError(
        "YouTube isn't playing this video right now. Try again in a while. (This content isn't available, try again later.)",
        "unplayable",
      ),
    );
    vi.mocked(fetchLiveVideos).mockResolvedValue({ videos: [] });

    const tree = await renderWatchPage({ v: VIDEO_ID });
    const unavailable = findUnavailable(tree);

    expect(unavailable?.props.title).toBe("Video unavailable");
    expect(unavailable?.props.message).toContain(
      "YouTube isn't playing this video right now.",
    );
    expect(unavailable?.props.message).not.toContain("refusing OwnTube");
    expect(unavailable?.props.blocked).toBeUndefined();
    expect(unavailable?.props.temporary).toBe(true);
    expect(unavailable?.props.watchHref).toBe(
      `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    );
    expect(fetchVideoDetail).toHaveBeenCalledTimes(1);
    expect(fetchLiveVideos).not.toHaveBeenCalled();
  });

  it("still throws ambiguous transport failures to the existing error boundary", async () => {
    const outage = new UpstreamUnavailableError(
      "YouTube is unavailable right now. Try again later.",
    );
    vi.mocked(fetchVideoDetail).mockRejectedValue(outage);

    await expect(renderWatchPage({ v: VIDEO_ID })).rejects.toBe(outage);
  });
});
