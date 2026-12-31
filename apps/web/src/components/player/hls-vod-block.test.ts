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
  prefersNative: false,
  dashCalls: [] as Array<{
    src: string;
    startAt: number | undefined;
    autoPlay: boolean;
    sourceResumePlaying: boolean | undefined;
  }>,
  dashError: undefined as
    | ((denial?: "blocked" | "rate-limited" | "unplayable") => void)
    | undefined,
  playbackErrors: [] as Array<
    "blocked" | "rate-limited" | "unplayable" | undefined
  >,
  hlsCalls: [] as Array<{
    src: string;
    startAt: number | undefined;
    autoPlay: boolean;
    sourceResumePlaying: boolean | undefined;
  }>,
  chromeCalls: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/native-hls", () => ({
  prefersNativeHls: () => harness.prefersNative,
}));
vi.mock("@/components/player/player-adapters", () => ({
  useNativeAdapter: () => ({
    paused: true,
    waiting: false,
    canPlay: false,
    seeking: false,
    duration: 0,
    currentTime: 0,
    bufferedEnd: 0,
    volume: 1,
    muted: false,
    autoplayMuted: false,
    playbackRate: 1,
    pip: false,
    remote: false,
    seek: () => {},
    play: () => {},
    pause: () => {},
    togglePlay: () => {},
    setVolume: () => {},
    toggleMuted: () => {},
  }),
}));
vi.mock("@/components/player/player-captions", () => ({
  usePlayerCaptions: () => ({ kind: "none" }),
}));
vi.mock("@/components/player/player-media-hooks", () => ({
  useMiniPlayerMediaBootstrap: () => {},
  useReportVideoIntrinsics: () => {},
  useShortsNativeAutoplay: () => {},
}));
vi.mock("@/components/player/player-chrome", () => ({
  PlayerChrome: (props: Record<string, unknown>) => {
    harness.chromeCalls.push(props);
    return null;
  },
}));
vi.mock("@/components/player/player-settings-store", () => ({
  useLoopMode: (select: (state: { on: boolean }) => unknown) =>
    select({ on: false }),
  useSleepTimer: (select: (state: { timer: { kind: string } }) => unknown) =>
    select({ timer: { kind: "off" } }),
}));
vi.mock("@/components/player/player-stats", () => ({
  readEngineStats: () => ({ bandwidthKbps: 1200 }),
}));
vi.mock("@/hooks/use-background-playback", () => ({
  useBackgroundPlayback: () => {},
}));
vi.mock("@/hooks/use-dash-playback", () => ({
  supportedDashVideoFamilies: () => ["avc", "vp9"],
  useDashPlayback: (
    _videoRef: unknown,
    src: string,
    _streamKey: string,
    startAt: number | undefined,
    autoPlay: boolean,
    onFatalError:
      | ((denial?: "blocked" | "rate-limited" | "unplayable") => void)
      | undefined,
    _cap: unknown,
    _fullscreen: unknown,
    sourceResumePlaying: boolean | undefined,
  ) => {
    harness.dashCalls.push({
      src,
      startAt,
      autoPlay,
      sourceResumePlaying,
    });
    if (src) harness.dashError = onFatalError;
    return {
      items: [],
      activeId: null,
      mode: "auto",
      setQuality: () => {},
      audio: { items: [], index: 0, setIndex: () => {} },
    };
  },
}));
vi.mock("@/hooks/use-hls-vod-playback", () => ({
  useHlsVodPlayback: (
    _videoRef: unknown,
    src: string,
    _streamKey: string,
    startAt: number | undefined,
    autoPlay: boolean,
    _onError: unknown,
    _startBandwidth: unknown,
    sourceResumePlaying: boolean | undefined,
  ) => {
    harness.hlsCalls.push({
      src,
      startAt,
      autoPlay,
      sourceResumePlaying,
    });
    return {
      items: [],
      index: 0,
      setIndex: () => {},
      native: harness.prefersNative,
      quality: { items: [], activeLevel: -1, auto: true, setLevel: () => {} },
    };
  },
}));
vi.mock("@/lib/shorts-audio-pref", () => ({
  getShortsMuted: () => false,
  useShortsAudioPersist: () => {},
  useShortsUnmuteAfterPlay: () => {},
}));

import { HlsVodBlock } from "@/components/player/hls-vod-block";
import type { QualityModel } from "@/components/player/player-quality";

const SRC = "/media/v/SyntheticA1/master.m3u8?exp=1&sig=s";
const DASH = "/media/v/SyntheticA1/manifest.mpd?exp=1&sig=s";
const MASTER = [
  "#EXTM3U",
  "#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360",
  "360.m3u8",
  "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720",
  "720.m3u8",
  "#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080",
  "1080.m3u8",
  "",
].join("\n");
const SECOND_MASTER = [
  "#EXTM3U",
  "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720",
  "720.m3u8",
  "",
].join("\n");

function baseProps(overrides: Record<string, unknown> = {}) {
  return {
    src: SRC,
    dash: DASH,
    title: "test",
    reactKey: SRC,
    volume: 1,
    setVolume: () => {},
    settingsOpen: false,
    onSettingsOpenChange: () => {},
    chapters: [],
    cinemaMode: false,
    onExitCinema: () => {},
    onToggleCinema: () => {},
    onPlaybackError: (denial?: "blocked" | "rate-limited" | "unplayable") => {
      harness.playbackErrors.push(denial);
    },
    autoplayNext: true,
    onToggleAutoplayNext: () => {},
    onPlayNext: () => {},
    autoplay: true,
    qualityLock: "off",
    defaultQualityHeightCap: 1080,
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

async function mount(props: Record<string, unknown>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await React.act(async () => {
    root?.render(
      React.createElement(
        HlsVodBlock as React.ComponentType<Record<string, unknown>>,
        props,
      ),
    );
  });
  await flush();
  return {
    rerender: async (next: Record<string, unknown>) => {
      await React.act(async () => {
        root?.render(
          React.createElement(
            HlsVodBlock as React.ComponentType<Record<string, unknown>>,
            next,
          ),
        );
      });
      await flush();
    },
    video: () => host?.querySelector("video") as HTMLVideoElement,
  };
}

function setVideo(
  video: HTMLVideoElement,
  values: {
    currentTime?: number;
    paused?: boolean;
    ended?: boolean;
    readyState?: number;
    videoWidth?: number;
    videoHeight?: number;
  },
) {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      Object.defineProperty(video, key, {
        value,
        writable: true,
        configurable: true,
      });
    }
  }
}

function fire(video: HTMLVideoElement, type: string) {
  video.dispatchEvent(new Event(type));
}

function fallbackHlsCalls() {
  return harness.hlsCalls.filter((call) => call.src.includes("master.m3u8"));
}

function lastChromeQuality(): QualityModel {
  const call = [...harness.chromeCalls]
    .reverse()
    .find((entry) => entry.quality);
  return call?.quality as QualityModel;
}

function reportMobilePicker(open: boolean) {
  const call = [...harness.chromeCalls]
    .reverse()
    .find((entry) => typeof entry.onMobileMenuOpenChange === "function");
  if (!call) throw new Error("PlayerChrome mobile-menu callback missing");
  (call.onMobileMenuOpenChange as (open: boolean) => void)(open);
}

beforeEach(() => {
  harness.prefersNative = false;
  harness.dashCalls.length = 0;
  harness.dashError = undefined;
  harness.playbackErrors.length = 0;
  harness.hlsCalls.length = 0;
  harness.chromeCalls.length = 0;
});

afterEach(async () => {
  if (root) {
    await React.act(async () => root?.unmount());
  }
  root = null;
  host?.remove();
  host = null;
  vi.unstubAllGlobals();
});

describe("HlsVodBlock DASH failure fallback", () => {
  it("hands a never-started source to HLS with normal autoplay and no false pause", async () => {
    const mounted = await mount(baseProps({ autoplay: true }));
    expect(harness.dashError).toBeTypeOf("function");
    const video = (host?.querySelector("video") ?? null) as HTMLVideoElement;
    setVideo(video, { currentTime: 0, paused: true, readyState: 4 });
    // A media-element pause on a source that never started (no play intent)
    // must not be captured as a viewer pause during fallback.
    await React.act(async () => {
      fire(video, "pause");
    });
    await React.act(async () => {
      harness.dashError?.();
    });
    await flush();
    const calls = fallbackHlsCalls();
    expect(calls.length).toBeGreaterThan(0);
    const last = calls[calls.length - 1];
    expect(last.autoPlay).toBe(true);
    expect(last.sourceResumePlaying).toBeUndefined();
    // One fallback transition only; no repeated DASH starts after the error.
    expect(new Set(fallbackHlsCalls().map((call) => call.src)).size).toBe(1);
    expect(harness.playbackErrors).toEqual([]);
    const dashStarts = harness.dashCalls.filter((call) => call.src).length;
    await mounted.rerender(baseProps({ autoplay: true, title: "changed" }));
    expect(harness.dashCalls.filter((call) => call.src).length).toBe(
      dashStarts,
    );
  });

  it.each(["blocked", "rate-limited", "unplayable"] as const)(
    "stops DASH fallback and surfaces a %s terminal failure without starting HLS",
    async (denial) => {
      const mounted = await mount(baseProps({ autoplay: true }));
      const video = mounted.video();
      setVideo(video, { currentTime: 4, paused: false, readyState: 4 });
      fire(video, "playing");
      const dashStarts = harness.dashCalls.filter((call) => call.src).length;
      expect(dashStarts).toBe(1);

      await React.act(async () => {
        harness.dashError?.(denial);
      });
      await flush();

      expect(fallbackHlsCalls()).toHaveLength(0);
      expect(harness.hlsCalls.filter((call) => call.src)).toHaveLength(0);
      expect(harness.playbackErrors).toEqual([denial]);
      expect(harness.dashCalls.filter((call) => call.src).length).toBe(
        dashStarts,
      );
      await mounted.rerender(baseProps({ autoplay: true, title: "changed" }));
      expect(fallbackHlsCalls()).toHaveLength(0);
      expect(harness.playbackErrors).toEqual([denial]);
    },
  );

  it("keeps autoplay off for a never-started fallback", async () => {
    await mount(baseProps({ autoplay: false }));
    const video = (host?.querySelector("video") ?? null) as HTMLVideoElement;
    setVideo(video, { currentTime: 0, paused: true, readyState: 0 });
    await React.act(async () => {
      harness.dashError?.();
    });
    await flush();
    const last = fallbackHlsCalls().at(-1);
    expect(last?.autoPlay).toBe(false);
    expect(last?.sourceResumePlaying).toBeUndefined();
  });

  it("preserves a manual play intent made before startup", async () => {
    await mount(baseProps({ autoplay: false }));
    const video = (host?.querySelector("video") ?? null) as HTMLVideoElement;
    setVideo(video, { currentTime: 0, paused: true, readyState: 0 });
    fire(video, "play");
    await React.act(async () => {
      harness.dashError?.();
    });
    await flush();
    const last = fallbackHlsCalls().at(-1);
    expect(last?.sourceResumePlaying).toBe(true);
  });

  it("keeps a real pause at zero after playback started", async () => {
    const mounted = await mount(baseProps({ autoplay: true }));
    const video = mounted.video();
    setVideo(video, {
      currentTime: 12.5,
      paused: false,
      readyState: 4,
    });
    fire(video, "play");
    fire(video, "playing");
    setVideo(video, { currentTime: 0, paused: true, readyState: 4 });
    fire(video, "pause");
    await React.act(async () => {
      harness.dashError?.();
    });
    await flush();
    const last = fallbackHlsCalls().at(-1);
    expect(last?.sourceResumePlaying).toBe(false);
    expect(last?.startAt ?? 0).toBe(0);
    // A later unrelated re-render must not restart or clear the latched intent.
    await mounted.rerender(baseProps({ autoplay: true, title: "changed" }));
    const afterRerender = fallbackHlsCalls().at(-1);
    expect(afterRerender?.sourceResumePlaying).toBe(false);
    expect(new Set(fallbackHlsCalls().map((call) => call.src)).size).toBe(1);
    const dashStarts = harness.dashCalls.filter((call) => call.src).length;
    await mounted.rerender(baseProps({ autoplay: true, title: "changed-2" }));
    expect(harness.dashCalls.filter((call) => call.src).length).toBe(
      dashStarts,
    );
  });
  it("does not carry latched intent to a new media key/source", async () => {
    const mounted = await mount(baseProps({ autoplay: true }));
    const firstVideo = mounted.video();
    setVideo(firstVideo, {
      currentTime: 12.5,
      paused: false,
      readyState: 4,
    });
    await React.act(async () => {
      fire(firstVideo, "play");
      fire(firstVideo, "playing");
    });
    await React.act(async () => {
      harness.dashError?.();
    });
    await flush();
    expect(fallbackHlsCalls().at(-1)?.sourceResumePlaying).toBe(true);

    const nextSrc = "/media/v/aaaaaaaaaaa/master.m3u8?exp=1&sig=s";
    await mounted.rerender(
      baseProps({
        src: nextSrc,
        reactKey: nextSrc,
        dash: null,
        autoplay: true,
      }),
    );
    const nextCall = harness.hlsCalls
      .filter((call) => call.src.includes("/media/v/aaaaaaaaaaa/"))
      .at(-1);
    expect(nextCall).toBeDefined();
    expect(nextCall?.sourceResumePlaying).toBeUndefined();
  });
});

describe("HlsVodBlock native quality baseline", () => {
  it("keeps the manifest URL stable while variants load and defers the master probe", async () => {
    harness.prefersNative = true;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => ({
      ok: true,
      text: async () => MASTER,
    }));
    vi.stubGlobal("fetch", fetchMock);
    const props = baseProps({
      dash: null,
      qualityLock: "480p",
      settingsOpen: false,
    });
    const mounted = await mount(props);
    expect(fetchMock).not.toHaveBeenCalled();
    const initialSrc = harness.hlsCalls
      .map((call) => call.src)
      .filter((src) => src.includes("master.m3u8"))
      .at(-1);
    expect(initialSrc).toBe(`${SRC}&height=480`);

    const video = mounted.video();
    setVideo(video, { videoWidth: 640, videoHeight: 360 });
    await React.act(async () => {
      fire(video, "loadedmetadata");
    });
    await flush();
    // Actual rung arrived (360p under the 480p lock); manifest URL must not move.
    expect(
      new Set(
        harness.hlsCalls
          .map((call) => call.src)
          .filter((src) => src.includes("master.m3u8")),
      ),
    ).toEqual(new Set([`${SRC}&height=480`]));
    expect(fetchMock).not.toHaveBeenCalled();
    const beforeMenu = lastChromeQuality();
    expect(beforeMenu.kind).toBe("progressive");
    if (beforeMenu.kind === "progressive") {
      expect(beforeMenu.items[beforeMenu.index]?.label).toBe("360p");
    }

    await mounted.rerender({ ...props, settingsOpen: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(SRC);
    await flush();
    expect(
      new Set(
        harness.hlsCalls
          .map((call) => call.src)
          .filter((src) => src.includes("master.m3u8")),
      ),
    ).toEqual(new Set([`${SRC}&height=480`]));
    const afterMenu = lastChromeQuality();
    expect(afterMenu.kind).toBe("progressive");
    if (afterMenu.kind === "progressive") {
      expect(afterMenu.items.map((item) => item.label)).toEqual([
        "Auto",
        "360p",
        "720p",
        "1080p",
        "Best available",
      ]);
      expect(afterMenu.items[afterMenu.index]?.label).toBe("360p");
    }
  });

  it("lets a session-only pick swap source and preserve play intent", async () => {
    harness.prefersNative = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL) => ({
        ok: true,
        text: async () => MASTER,
      })),
    );
    const props = baseProps({
      dash: null,
      qualityLock: "480p",
      settingsOpen: true,
    });
    const mounted = await mount(props);
    await flush();
    const video = mounted.video();
    setVideo(video, {
      currentTime: 12.4,
      paused: false,
      readyState: 4,
      videoWidth: 640,
      videoHeight: 360,
    });
    await React.act(async () => {
      fire(video, "play");
      fire(video, "playing");
    });
    const menu = lastChromeQuality();
    expect(menu.kind).toBe("progressive");
    if (menu.kind !== "progressive") return;
    const pick720 = menu.items.findIndex((item) =>
      item.label.startsWith("720p"),
    );
    await React.act(async () => {
      menu.setIndex(pick720);
    });
    await flush();
    const picked = harness.hlsCalls.at(-1);
    expect(picked?.src).toBe(`${SRC}&height=720`);
    expect(picked?.startAt).toBe(12.4);
    expect(picked?.sourceResumePlaying).toBe(true);
    expect(lastChromeQuality().kind).toBe("progressive");
  });

  it("preserves a pause at zero across a session-only pick", async () => {
    harness.prefersNative = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL) => ({
        ok: true,
        text: async () => MASTER,
      })),
    );
    const props = baseProps({
      dash: null,
      qualityLock: "480p",
      settingsOpen: true,
    });
    const mounted = await mount(props);
    await flush();
    const video = mounted.video();
    setVideo(video, {
      currentTime: 12.4,
      paused: false,
      readyState: 4,
      videoWidth: 640,
      videoHeight: 360,
    });
    await React.act(async () => {
      fire(video, "play");
      fire(video, "playing");
    });
    setVideo(video, { currentTime: 0, paused: true, readyState: 4 });
    await React.act(async () => {
      fire(video, "pause");
    });
    const menu = lastChromeQuality();
    expect(menu.kind).toBe("progressive");
    if (menu.kind !== "progressive") return;
    const pick720 = menu.items.findIndex((item) =>
      item.label.startsWith("720p"),
    );
    await React.act(async () => {
      menu.setIndex(pick720);
    });
    await flush();
    const picked = harness.hlsCalls.at(-1);
    expect(picked?.src).toBe(`${SRC}&height=720`);
    expect(picked?.startAt ?? 0).toBe(0);
    expect(picked?.sourceResumePlaying).toBe(false);
  });

  it("does not record a spurious pause on a never-started source as user intent", async () => {
    harness.prefersNative = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL) => ({
        ok: true,
        text: async () => MASTER,
      })),
    );
    const mounted = await mount(
      baseProps({ dash: null, qualityLock: "480p", settingsOpen: true }),
    );
    await flush();
    const video = mounted.video();
    setVideo(video, { currentTime: 0, paused: true, readyState: 4 });
    await React.act(async () => {
      fire(video, "pause");
    });
    await mounted.rerender(
      baseProps({ dash: null, qualityLock: "720p", settingsOpen: true }),
    );
    const picked = harness.hlsCalls.at(-1);
    expect(picked?.src).toBe(`${SRC}&height=720`);
    expect(picked?.sourceResumePlaying).toBeUndefined();
  });
});

describe("HlsVodBlock native picker discovery", () => {
  it("treats the mobile sheet callback as picker visibility without a parent flag flip", async () => {
    harness.prefersNative = true;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => ({
      ok: true,
      text: async () => MASTER,
    }));
    vi.stubGlobal("fetch", fetchMock);
    await mount(
      baseProps({ dash: null, qualityLock: "480p", settingsOpen: false }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    await React.act(async () => {
      reportMobilePicker(true);
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      new Set(
        harness.hlsCalls
          .map((call) => call.src)
          .filter((src) => src.includes("master.m3u8")),
      ),
    ).toEqual(new Set([`${SRC}&height=480`]));
    await React.act(async () => {
      reportMobilePicker(false);
    });
    await flush();
    await React.act(async () => {
      reportMobilePicker(true);
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries after a failed master probe and caches only a usable master", async () => {
    harness.prefersNative = true;
    const responses = [
      { ok: false, text: async () => "" },
      { ok: true, text: async () => MASTER },
    ];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => {
      return responses.shift() ?? { ok: true, text: async () => MASTER };
    });
    vi.stubGlobal("fetch", fetchMock);
    await mount(
      baseProps({ dash: null, qualityLock: "480p", settingsOpen: false }),
    );
    await React.act(async () => {
      reportMobilePicker(true);
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lastChromeQuality().kind).toBe("none");
    await React.act(async () => {
      reportMobilePicker(false);
    });
    await flush();
    await React.act(async () => {
      reportMobilePicker(true);
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const menu = lastChromeQuality();
    expect(menu.kind).toBe("progressive");
    if (menu.kind === "progressive") {
      expect(menu.items.map((item) => item.label)).toEqual([
        "Auto",
        "360p",
        "720p",
        "1080p",
        "Best available",
      ]);
    }
    await React.act(async () => {
      reportMobilePicker(false);
    });
    await flush();
    await React.act(async () => {
      reportMobilePicker(true);
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ignores an older master response after the media key/source changes", async () => {
    harness.prefersNative = true;
    const pending = new Map<
      string,
      (res: { ok: boolean; text: () => Promise<string> }) => void
    >();
    const fetchMock = vi.fn(
      (input: RequestInfo | URL) =>
        new Promise<{ ok: boolean; text: () => Promise<string> }>((resolve) => {
          pending.set(String(input), resolve);
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const srcB = "/media/v/aaaaaaaaaaa/master.m3u8?exp=1&sig=s";
    const mounted = await mount(
      baseProps({
        src: SRC,
        reactKey: SRC,
        dash: null,
        qualityLock: "480p",
        settingsOpen: true,
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await mounted.rerender(
      baseProps({
        src: srcB,
        reactKey: srcB,
        dash: null,
        qualityLock: "480p",
        settingsOpen: true,
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await React.act(async () => {
      pending.get(SRC)?.({ ok: true, text: async () => MASTER });
      await Promise.resolve();
    });
    await flush();
    // The old video's variant list must not populate the new media key.
    expect(lastChromeQuality().kind).toBe("none");
    await React.act(async () => {
      pending.get(srcB)?.({ ok: true, text: async () => SECOND_MASTER });
      await Promise.resolve();
    });
    await flush();
    const menu = lastChromeQuality();
    expect(menu.kind).toBe("progressive");
    if (menu.kind === "progressive") {
      expect(menu.items.map((item) => item.label)).toEqual([
        "Auto",
        "720p",
        "Best available",
      ]);
    }
    expect(
      harness.hlsCalls
        .filter((call) => call.src.includes("/media/v/aaaaaaaaaaa/"))
        .every((call) => call.src.includes("height=480")),
    ).toBe(true);
  });
});
