// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (
    globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

const harness = vi.hoisted(() => ({
  // One entry per mounted HlsVodBlock (stream start), with its callbacks.
  blocks: [] as Array<{
    onPlaybackError?: (
      denial?: "blocked" | "rate-limited" | "unplayable",
    ) => void;
    onEnded?: () => void;
    shortsActive?: boolean;
  }>,
  endedCalls: 0,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
}));
vi.mock("@/components/player/hls-vod-block", () => ({
  HlsVodBlock: (props: Record<string, unknown>) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: record once per mount, like a real stream start.
    React.useEffect(() => {
      harness.blocks.push({
        onPlaybackError: props.onPlaybackError as
          | ((denial?: "blocked" | "rate-limited" | "unplayable") => void)
          | undefined,
        onEnded: props.onEnded as (() => void) | undefined,
        shortsActive: props.shortsActive as boolean | undefined,
      });
    }, []);
    return React.createElement("div", {
      "data-testid": "hls-block",
      "data-shorts-active": String(props.shortsActive ?? ""),
    });
  },
}));
vi.mock("@/components/player/live-block", () => ({
  LiveBlock: () => React.createElement("div", { "data-testid": "live-block" }),
}));
vi.mock("@/components/player/player-settings-store", () => ({
  hydratePlayerSettings: () => {},
  useAmbientMode: () => false,
  useSleepTimer: {
    getState: () => ({
      timer: { kind: "off" },
      setOff: () => {},
    }),
  },
}));
vi.mock("@/components/player/watch-queue", () => ({
  playFromQueue: () => {},
  readWatchQueue: () => [],
}));
vi.mock("@/components/watch/watch-cinema-context", () => ({
  useWatchCinema: () => null,
}));
vi.mock("@/hooks/use-scrub-frame-preview", () => ({
  mergeScrubPreview: () => null,
  useScrubFramePreview: () => ({
    primeFrames: () => {},
    frameAt: () => null,
  }),
}));
vi.mock("@/hooks/use-sponsorblock-segments", () => ({
  useSponsorBlockSegments: () => ({
    segments: [],
    prefs: { enabled: false, autoSkip: false, categories: [] },
  }),
}));
vi.mock("@/trpc/react", () => ({
  trpc: {
    settings: {
      update: { useMutation: () => ({ mutate: () => {} }) },
    },
  },
}));

import { VideoPlayer } from "@/components/player/video-player";

const VIDEO_ID = "SyntheticB1";

function props(overrides: Record<string, unknown> = {}) {
  return {
    videoId: VIDEO_ID,
    payload: {
      mode: "hls" as const,
      src: `/media/v/${VIDEO_ID}/master.m3u8?exp=1&sig=s`,
      dash: null,
    },
    title: "Synthetic short",
    shortsMode: true,
    onEnded: () => {
      harness.endedCalls += 1;
    },
    ...overrides,
  };
}

let host: HTMLDivElement | null = null;
let root: Root | null = null;

async function flush() {
  await React.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount(next: Record<string, unknown>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await React.act(async () => {
    root?.render(
      React.createElement(
        VideoPlayer as React.ComponentType<Record<string, unknown>>,
        next,
      ),
    );
  });
  await flush();
  return {
    rerender: async (nextProps: Record<string, unknown>) => {
      await React.act(async () => {
        root?.render(
          React.createElement(
            VideoPlayer as React.ComponentType<Record<string, unknown>>,
            nextProps,
          ),
        );
      });
      await flush();
    },
    text: () => host?.textContent ?? "",
    block: () => host?.querySelector('[data-testid="hls-block"]'),
  };
}

beforeEach(() => {
  harness.blocks.length = 0;
  harness.endedCalls = 0;
});

afterEach(async () => {
  if (root) {
    await React.act(async () => root?.unmount());
  }
  root = null;
  host?.remove();
  host = null;
});

describe("VideoPlayer Shorts playback failure", () => {
  it("stays on the failed slide without advancing, and offers only Shorts recovery", async () => {
    const mounted = await mount(props());
    expect(harness.blocks).toHaveLength(1);
    expect(mounted.block()).not.toBeNull();

    // First fatal refusal: no advance, no second stream start, recovery shown.
    await React.act(async () => {
      harness.blocks[0].onPlaybackError?.("blocked");
    });
    await flush();

    expect(harness.endedCalls).toBe(0);
    expect(harness.blocks).toHaveLength(1);
    expect(mounted.block()).toBeNull();
    expect(mounted.text()).toContain("refusing OwnTube");
    expect(mounted.text()).toContain("Try again");
    expect(mounted.text()).toContain("Open in watch page");
    // The recovery link is the plain watch page — never the Kids player,
    // and there is no official YouTube link from Shorts.
    expect(host?.querySelector('a[href="/kids/watch"]')).toBeNull();
    expect(host?.querySelector('a[href^="/watch"]')).not.toBeNull();
    expect(host?.querySelector('a[href*="youtube.com"]')).toBeNull();

    // A late duplicate fatal report must not advance or restart either.
    await React.act(async () => {
      harness.blocks[0].onPlaybackError?.("blocked");
    });
    await flush();
    expect(harness.endedCalls).toBe(0);
    expect(harness.blocks).toHaveLength(1);
  });

  it("does not advance on an unknown (generic) fatal failure either", async () => {
    const mounted = await mount(props());
    await React.act(async () => {
      harness.blocks[0].onPlaybackError?.();
    });
    await flush();

    expect(harness.endedCalls).toBe(0);
    expect(mounted.text()).toContain("couldn't load this stream");
  });

  it("does not advance when an inactive pre-warmed slide fails", async () => {
    const mounted = await mount(props({ shortsActive: false }));
    expect(harness.blocks).toHaveLength(1);
    expect(mounted.block()?.getAttribute("data-shorts-active")).toBe("false");

    await React.act(async () => {
      harness.blocks[0].onPlaybackError?.("rate-limited");
    });
    await flush();

    expect(harness.endedCalls).toBe(0);
    expect(harness.blocks).toHaveLength(1);
    expect(mounted.text()).toContain("rate-limiting OwnTube");
  });

  it("still advances on a completed short (natural end)", async () => {
    await mount(props());
    expect(harness.blocks).toHaveLength(1);

    await React.act(async () => {
      harness.blocks[0].onEnded?.();
    });
    await flush();

    expect(harness.endedCalls).toBe(1);
    expect(harness.blocks).toHaveLength(1);
  });

  it("retries locally only when the viewer asks, then a fresh end advances", async () => {
    const mounted = await mount(props());
    await React.act(async () => {
      harness.blocks[0].onPlaybackError?.();
    });
    await flush();
    expect(harness.blocks).toHaveLength(1);

    const retryButton = [...(host?.querySelectorAll("button") ?? [])].find(
      (b) => b.textContent === "Try again",
    );
    expect(retryButton).toBeDefined();

    await React.act(async () => {
      retryButton?.click();
    });
    await flush();

    // Exactly one new stream start, from the explicit retry alone.
    expect(harness.blocks).toHaveLength(2);
    expect(mounted.block()).not.toBeNull();
    expect(harness.endedCalls).toBe(0);

    await React.act(async () => {
      harness.blocks[1].onEnded?.();
    });
    await flush();
    expect(harness.endedCalls).toBe(1);
  });

  it("keeps the normal watch failure links outside Shorts", async () => {
    const mounted = await mount(
      props({ shortsMode: false, shortsActive: undefined, onEnded: undefined }),
    );
    expect(harness.blocks).toHaveLength(1);

    await React.act(async () => {
      harness.blocks[0].onPlaybackError?.("blocked");
    });
    await flush();

    expect(mounted.text()).toContain("refusing OwnTube");
    expect(host?.querySelector('a[href^="/kids/watch"]')).not.toBeNull();
    expect(host?.querySelector('a[href*="youtube.com"]')).toBeNull();
    expect(harness.endedCalls).toBe(0);
  });
});
