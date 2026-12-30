// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VideoPlayerProps } from "@/components/player/video-player";

vi.hoisted(() => {
  (
    globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

const harness = vi.hoisted(() => ({
  routerPush: vi.fn(),
  playFromQueue: vi.fn(),
  markNextPlaySource: vi.fn(),
  settingsUpdate: vi.fn(),
  sleepKind: "off" as "off" | "end",
  sleepSetOff: vi.fn(),
  queue: [] as Array<{ href: string; title: string }>,
  hlsProps: null as Record<string, unknown> | null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: harness.routerPush }),
}));

vi.mock("@/components/player/hls-vod-block", async () => {
  const React = await import("react");
  return {
    HlsVodBlock: (props: Record<string, unknown>) => {
      harness.hlsProps = props;
      return React.createElement("video", {
        key: String(props.reactKey),
        "data-testid": "player-video",
        onEnded: props.onEnded as (() => void) | undefined,
      });
    },
  };
});
vi.mock("@/components/player/live-block", () => ({ LiveBlock: () => null }));
vi.mock("@/components/player/playback-failure", async () => {
  const React = await import("react");
  return {
    PlaybackFailure: () =>
      React.createElement("div", { "data-testid": "playback-failure" }),
  };
});
vi.mock("@/components/player/player-settings-store", () => ({
  hydratePlayerSettings: () => {},
  useAmbientMode: (select: (state: { on: boolean }) => unknown) =>
    select({ on: false }),
  useSleepTimer: {
    getState: () => ({
      timer: { kind: harness.sleepKind },
      setOff: () => {
        harness.sleepSetOff();
        harness.sleepKind = "off";
      },
    }),
  },
}));
vi.mock("@/components/player/watch-queue", () => ({
  readWatchQueue: () => harness.queue,
  playFromQueue: harness.playFromQueue,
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
  useSponsorBlockSegments: () => ({ segments: [], prefs: {} }),
}));
vi.mock("@/lib/default-playback-quality", () => ({
  DEFAULT_PLAYBACK_QUALITY: "1080p",
  heightCapForDefaultQuality: () => 1080,
  readDefaultPlaybackQuality: () => "1080p",
}));
vi.mock("@/lib/play-source", () => ({
  markNextPlaySource: harness.markNextPlaySource,
}));
vi.mock("@/lib/player-media-prefs", () => ({
  readPlayerMediaPrefs: () => ({ volume: 1 }),
  writePlayerVolumeOnly: () => {},
}));
vi.mock("@/lib/quality-lock", () => ({
  DEFAULT_QUALITY_LOCK: "off",
  readQualityLock: () => "off",
}));
vi.mock("@/trpc/react", () => ({
  trpc: {
    settings: {
      update: {
        useMutation: () => ({ mutate: harness.settingsUpdate }),
      },
    },
  },
}));

import { VideoPlayer } from "@/components/player/video-player";

const VIDEO_ID = "dQw4w9WgXcQs";
const NEXT = { href: "/watch?v=next0000001", title: "Next video" };

function baseProps(
  overrides: Partial<VideoPlayerProps> = {},
): VideoPlayerProps {
  return {
    videoId: VIDEO_ID,
    payload: {
      mode: "hls",
      src: "/media/v/SyntheticA1/master.m3u8?exp=1",
      dash: "/media/v/SyntheticA1/manifest.mpd?exp=1",
    },
    title: "Synthetic video",
    durationSeconds: 2,
    upNext: null,
    autoplayNextDefault: true,
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root | null = null;

async function mount(props: VideoPlayerProps) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await React.act(async () => {
    root?.render(React.createElement(VideoPlayer, props));
  });
}

async function rerender(props: VideoPlayerProps) {
  await React.act(async () => {
    root?.render(React.createElement(VideoPlayer, props));
  });
}

function video(): HTMLVideoElement {
  const el = host.querySelector("video");
  if (!el) throw new Error("player video not rendered");
  return el;
}

function setEnded(el: HTMLVideoElement, ended: boolean) {
  Object.defineProperty(el, "ended", {
    configurable: true,
    value: ended,
    writable: true,
  });
}

async function endVideo(el = video()) {
  setEnded(el, true);
  await React.act(async () => {
    el.dispatchEvent(new Event("ended"));
  });
  await React.act(async () => {
    await Promise.resolve();
  });
}

async function advanceCountdown() {
  for (let second = 0; second < 4; second++) {
    await React.act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
  }
}

function showsCountdown(): boolean {
  return (host.textContent ?? "").includes("Next in 3s: Next video");
}

beforeEach(() => {
  vi.useFakeTimers();
  harness.routerPush.mockReset();
  harness.playFromQueue.mockReset();
  harness.markNextPlaySource.mockReset();
  harness.settingsUpdate.mockReset();
  harness.sleepKind = "off";
  harness.sleepSetOff.mockReset();
  harness.queue = [];
  harness.hlsProps = null;
});

afterEach(async () => {
  if (root) {
    await React.act(async () => root?.unmount());
    root = null;
  }
  host.remove();
  vi.useRealTimers();
});

describe("VideoPlayer Watch Up next end handling", () => {
  it("handles a natural end once with an available target, as before", async () => {
    await mount(baseProps({ upNext: NEXT }));
    expect(showsCountdown()).toBe(false);
    await endVideo();
    expect(showsCountdown()).toBe(true);
    await advanceCountdown();
    expect(harness.routerPush).toHaveBeenCalledTimes(1);
    expect(harness.routerPush).toHaveBeenCalledWith(NEXT.href);
  });

  it("starts the countdown when a late target arrives for an ended source while autoplay stays enabled", async () => {
    const windowDispatch = vi.spyOn(window, "dispatchEvent");
    const documentDispatch = vi.spyOn(document, "dispatchEvent");
    await mount(baseProps({ upNext: null, upNextPending: true }));
    await endVideo();
    expect(showsCountdown()).toBe(false);

    await rerender(baseProps({ upNext: NEXT, upNextPending: false }));
    expect(showsCountdown()).toBe(true);
    await advanceCountdown();
    expect(harness.routerPush).toHaveBeenCalledTimes(1);
    expect(harness.routerPush).toHaveBeenCalledWith(NEXT.href);
    expect(windowDispatch).not.toHaveBeenCalled();
    expect(documentDispatch).not.toHaveBeenCalled();
  });

  it("clears the ended wait when resolution yields no target", async () => {
    await mount(baseProps({ upNext: null, upNextPending: true }));
    await endVideo();
    await rerender(baseProps({ upNext: null, upNextPending: false }));
    expect(showsCountdown()).toBe(false);
    await rerender(baseProps({ upNext: NEXT, upNextPending: false }));
    expect(showsCountdown()).toBe(false);
  });

  it("does not start the late countdown once explicit autoplay is turned off", async () => {
    await mount(baseProps({ upNext: null, upNextPending: true }));
    await endVideo();
    await rerender(
      baseProps({
        upNext: null,
        upNextPending: true,
        autoplayNextDefault: false,
      }),
    );
    await rerender(baseProps({ upNext: NEXT, upNextPending: false }));
    expect(showsCountdown()).toBe(false);
  });

  it("does not replay an old end after replay/seek; a later natural end is handled once", async () => {
    await mount(baseProps({ upNext: null, upNextPending: true }));
    const el = video();
    await endVideo(el);
    setEnded(el, false);
    await rerender(baseProps({ upNext: NEXT, upNextPending: false }));
    expect(showsCountdown()).toBe(false);

    await endVideo(el);
    expect(showsCountdown()).toBe(true);
    await advanceCountdown();
    expect(harness.routerPush).toHaveBeenCalledTimes(1);
  });

  it("clears the ended wait when the playback source changes", async () => {
    await mount(baseProps({ upNext: null, upNextPending: true }));
    await endVideo();
    await rerender(
      baseProps({
        payload: {
          mode: "hls",
          src: "/media/v/SyntheticB2/master.m3u8?exp=1",
          dash: "/media/v/SyntheticB2/manifest.mpd?exp=1",
        },
        upNext: NEXT,
        upNextPending: false,
      }),
    );
    expect(showsCountdown()).toBe(false);
  });

  it("clears the ended wait on playback failure/refusal", async () => {
    await mount(baseProps({ upNext: null, upNextPending: true }));
    await endVideo();
    await React.act(async () => {
      (harness.hlsProps?.onPlaybackError as (() => void) | undefined)?.();
    });
    await rerender(baseProps({ upNext: NEXT, upNextPending: false }));
    expect(showsCountdown()).toBe(false);
  });

  it("lets sleep-at-end win over a pending late target", async () => {
    harness.sleepKind = "end";
    await mount(baseProps({ upNext: null, upNextPending: true }));
    await endVideo();
    expect(harness.sleepSetOff).toHaveBeenCalledTimes(1);
    await rerender(baseProps({ upNext: NEXT, upNextPending: false }));
    expect(showsCountdown()).toBe(false);
  });

  it("keeps the null-vs-undefined queue distinction at natural end", async () => {
    harness.queue = [{ href: "/watch?v=queued0001", title: "Queued video" }];
    await mount(baseProps({ upNext: null }));
    await endVideo();
    expect(showsCountdown()).toBe(false);

    await rerender(baseProps({ upNext: undefined }));
    await React.act(async () => {
      root?.unmount();
    });
    root = null;
    host.remove();
    await mount(baseProps({ upNext: undefined }));
    await endVideo();
    expect((host.textContent ?? "").includes("Next in 3s: Queued video")).toBe(
      true,
    );
    await advanceCountdown();
    expect(harness.playFromQueue).toHaveBeenCalledTimes(1);
    expect(harness.playFromQueue).toHaveBeenCalledWith(
      { href: "/watch?v=queued0001", title: "Queued video" },
      { href: `/watch?v=${VIDEO_ID}`, title: "Synthetic video" },
      harness.routerPush,
    );
  });

  it("handles a clip ending after the late target has already arrived", async () => {
    await mount(baseProps({ upNext: null, upNextPending: true }));
    await rerender(baseProps({ upNext: NEXT, upNextPending: false }));
    expect(showsCountdown()).toBe(false);
    await endVideo();
    expect(showsCountdown()).toBe(true);
    await advanceCountdown();
    expect(harness.routerPush).toHaveBeenCalledTimes(1);
  });
});
