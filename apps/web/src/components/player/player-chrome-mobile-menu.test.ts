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
  sheetProps: [] as Array<{
    open: boolean;
    onOpenChange: (open: boolean) => void;
  }>,
  router: {
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
    refresh: vi.fn(),
  },
  hlsCalls: [] as Array<{ src: string; sourceResumePlaying: unknown }>,
  blockAdapter: {
    paused: true,
    waiting: false,
    canPlay: true,
    seeking: false,
    duration: 100,
    currentTime: 0,
    bufferedEnd: 0,
    volume: 1,
    muted: false,
    autoplayMuted: false,
    playbackRate: 1,
    play: () => {},
    pause: () => {},
    togglePaused: () => {},
    seek: () => {},
    seekPreview: () => {},
    setVolume: () => {},
    adjustVolume: () => {},
    toggleMuted: () => {},
    setPlaybackRate: () => {},
    canPictureInPicture: false,
    pictureInPicture: false,
    togglePictureInPicture: () => {},
    castButton: { available: false },
    castActive: false,
    castAudioStaysLocal: false,
    castError: false,
    showCastPicker: () => {},
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => harness.router,
}));
vi.mock("@/components/player/player-context", () => ({
  useActiveViewerIsAuthed: () => false,
}));
vi.mock("@/components/player/player-cast", () => ({
  CastAudioNotice: () => null,
  CastingScreen: () => null,
  SentToTvScreen: () => null,
  TvButton: () => null,
}));
vi.mock("@/components/player/player-controls", () => ({
  ProgressBar: () => null,
  ShortsProgressBar: () => null,
  ShortsTopControls: () => null,
  VolumeSlider: () => null,
}));
vi.mock("@/components/player/player-fullscreen", () => ({
  useFullscreenShell: () => ({ active: false, toggle: () => {} }),
  useIdleVisible: () => ({ visible: true, ping: () => {}, hide: () => {} }),
}));
vi.mock("@/components/player/player-overlay", () => ({
  PlayPauseBezel: () => null,
  SeekIndicator: () => null,
  TouchTransport: () => null,
  useCoarsePointer: () => true,
  useSeekIndicator: () => ({
    seekIndicator: undefined,
    showSeek: () => {},
    clearSeek: () => {},
  }),
}));
vi.mock("@/components/player/player-payload", () => ({}));
vi.mock("@/components/player/player-settings-menu", () => ({
  PlayerSettingsSheet: (props: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
  }) => {
    harness.sheetProps.push(props);
    return props.open
      ? React.createElement("div", { "data-testid": "mobile-settings-sheet" })
      : null;
  },
  SettingsMenu: () => null,
  PlayerContextMenu: () => null,
}));
vi.mock("@/components/player/player-stats", () => ({
  StatsForNerdsOverlay: () => null,
  readEngineStats: () => undefined,
  useStatsForNerds: (select: (state: { toggle: () => void }) => unknown) =>
    select({ toggle: () => {} }),
}));
vi.mock("@/components/player/watch-queue", () => ({
  playPreviousFromQueue: () => {},
  readQueueHistory: () => [],
  useQueueHistoryLength: () => 0,
}));
vi.mock("@/components/videos/use-video-actions", () => ({
  useVideoActions: () => ({
    isActive: () => false,
    markWatched: () => {},
    toggleQueue: () => {},
  }),
}));
vi.mock("@/components/videos/video-action-registry", () => ({
  VideoActionGlyph: () => null,
}));
vi.mock("@/components/videos/video-membership-context", () => ({
  useWatchProgress: () => null,
}));
vi.mock("@/hooks/use-cast-handoff", () => ({
  useCastHandoff: (adapter: unknown) => ({ adapter, castVideoProps: null }),
  castSourceUrl: () => undefined,
}));
vi.mock("@/hooks/use-sponsorblock-auto-skip", () => ({
  useSponsorBlockAutoSkip: () => {},
}));
vi.mock("@/components/player/player-keyboard", () => ({
  usePlayerKeyboardShortcuts: () => ({
    hold2xUi: false,
    rateBadge: null,
    suppressNextClickRef: { current: false },
    onSurfacePointerDown: () => {},
    onSurfacePointerUp: () => {},
    onSurfacePointerLeave: () => {},
  }),
}));
vi.mock("@/components/player/player-unmute-prompt", () => ({
  UnmutePrompt: () => null,
}));
vi.mock("@/components/player/scrub-preview", () => ({
  ScrubPreviewStage: () => null,
}));

vi.mock("@/lib/native-hls", () => ({
  prefersNativeHls: () => true,
}));
vi.mock("@/components/player/player-adapters", () => ({
  useNativeAdapter: () => harness.blockAdapter,
}));
vi.mock("@/components/player/player-captions", () => ({
  usePlayerCaptions: () => ({ kind: "none" }),
}));
vi.mock("@/components/player/player-media-hooks", () => ({
  useMiniPlayerMediaBootstrap: () => {},
  useReportVideoIntrinsics: () => {},
  useShortsNativeAutoplay: () => {},
}));
vi.mock("@/hooks/use-background-playback", () => ({
  useBackgroundPlayback: () => {},
}));
vi.mock("@/hooks/use-dash-playback", () => ({
  supportedDashVideoFamilies: () => ["avc"],
  useDashPlayback: () => ({
    items: [],
    activeId: null,
    mode: "auto",
    setQuality: () => {},
    audio: { items: [], index: 0, setIndex: () => {} },
  }),
}));
vi.mock("@/hooks/use-hls-vod-playback", () => ({
  useHlsVodPlayback: (
    _videoRef: unknown,
    src: string,
    _streamKey: string,
    _startAt: unknown,
    _autoPlay: boolean,
    _onError: unknown,
    _bandwidth: unknown,
    sourceResumePlaying: unknown,
  ) => {
    harness.hlsCalls.push({ src, sourceResumePlaying });
    return {
      items: [],
      index: 0,
      setIndex: () => {},
      native: true,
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
import { PlayerChrome } from "@/components/player/player-chrome";
import type { PlayerAdapter } from "@/components/player/player-types";

function adapter(): PlayerAdapter {
  return {
    paused: true,
    waiting: false,
    canPlay: true,
    seeking: false,
    duration: 100,
    currentTime: 0,
    bufferedEnd: 0,
    volume: 1,
    muted: false,
    autoplayMuted: false,
    playbackRate: 1,
    play: () => {},
    pause: () => {},
    togglePaused: () => {},
    seek: () => {},
    seekPreview: () => {},
    setVolume: () => {},
    adjustVolume: () => {},
    toggleMuted: () => {},
    setPlaybackRate: () => {},
    canPictureInPicture: false,
    pictureInPicture: false,
    togglePictureInPicture: () => {},
    castButton: { available: false },
    castActive: false,
    castAudioStaysLocal: false,
    castError: false,
    showCastPicker: () => {},
  } as unknown as PlayerAdapter;
}

let host: HTMLDivElement | null = null;
let root: Root | null = null;

async function flush() {
  await React.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount(
  props: Record<string, unknown>,
  onMobileMenuOpenChange: (open: boolean) => void,
) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const shell = document.createElement("div");
  const render = async (next: Record<string, unknown>) => {
    await React.act(async () => {
      root?.render(
        React.createElement(
          PlayerChrome as React.ComponentType<Record<string, unknown>>,
          {
            ...next,
            shellRef: { current: shell },
            adapter: adapter(),
            title: "test",
            chapters: [],
            quality: { kind: "none" },
            audio: { kind: "none" },
            captions: { kind: "none" },
            settingsOpen: false,
            onSettingsOpenChange: () => {},
            onMobileMenuOpenChange,
            cinemaMode: false,
            onExitCinema: () => {},
            onToggleCinema: () => {},
            videoId: "dQw4w9WgXcQ",
            sponsorSegments: [],
            sponsorBlockPrefs: {
              enabled: false,
              autoSkip: false,
              categories: [],
            },
            autoplayNext: false,
            onToggleAutoplayNext: () => {},
            onPlayNext: () => {},
          },
        ),
      );
    });
    await flush();
  };
  await render(props);
  return { rerender: render };
}

beforeEach(() => {
  harness.sheetProps.length = 0;
  harness.hlsCalls.length = 0;
  vi.clearAllMocks();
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

describe("PlayerChrome mobile settings sheet wiring", () => {
  it("reports the actual touch gear open/close to the player block without opening the desktop menu", async () => {
    const onMobileMenuOpenChange = vi.fn();
    const onSettingsOpenChange = vi.fn();
    const mounted = await mount(
      { onSettingsOpenChange },
      onMobileMenuOpenChange,
    );
    expect(harness.sheetProps.at(-1)?.open).toBe(false);
    expect(onMobileMenuOpenChange).toHaveBeenLastCalledWith(false);
    const gear = host?.querySelector<HTMLButtonElement>(
      'button[aria-label="Settings"]',
    );
    expect(gear).not.toBeNull();
    await React.act(async () => {
      gear?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
    expect(harness.sheetProps.at(-1)?.open).toBe(true);
    expect(onMobileMenuOpenChange).toHaveBeenLastCalledWith(true);
    expect(onSettingsOpenChange).not.toHaveBeenCalled();

    await React.act(async () => {
      harness.sheetProps.at(-1)?.onOpenChange(false);
    });
    await flush();
    expect(harness.sheetProps.at(-1)?.open).toBe(false);
    expect(onMobileMenuOpenChange).toHaveBeenLastCalledWith(false);

    // Going to the mini player hides the sheet; visibility follows.
    await React.act(async () => {
      gear?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
    expect(onMobileMenuOpenChange).toHaveBeenLastCalledWith(true);
    await mounted.rerender({ onSettingsOpenChange, miniMode: true });
    expect(onMobileMenuOpenChange).toHaveBeenLastCalledWith(false);
  });
});

const NATIVE_SRC = "/media/v/dQw4w9WgXcQ/master.m3u8?exp=1&sig=s";
const NATIVE_MASTER = [
  "#EXTM3U",
  "#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360",
  "360.m3u8",
  "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720",
  "720.m3u8",
  "#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080",
  "1080.m3u8",
  "",
].join("\n");

describe("HlsVodBlock native picker through the actual mobile sheet", () => {
  it("fetches the master ladder when the gear opens PlayerChrome's mobile sheet", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => ({
      ok: true,
      text: async () => NATIVE_MASTER,
    }));
    vi.stubGlobal("fetch", fetchMock);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const props = {
      src: NATIVE_SRC,
      dash: null,
      title: "native",
      reactKey: NATIVE_SRC,
      videoId: "dQw4w9WgXcQ",
      sponsorSegments: [],
      sponsorBlockPrefs: {
        enabled: false,
        autoSkip: false,
        categories: [],
      },
      volume: 1,
      setVolume: () => {},
      settingsOpen: false,
      onSettingsOpenChange: () => {},
      chapters: [],
      cinemaMode: false,
      onExitCinema: () => {},
      onToggleCinema: () => {},
      autoplayNext: false,
      onToggleAutoplayNext: () => {},
      onPlayNext: () => {},
      autoplay: true,
      qualityLock: "480p",
      defaultQualityHeightCap: 1080,
    };
    await React.act(async () => {
      root?.render(
        React.createElement(
          HlsVodBlock as React.ComponentType<Record<string, unknown>>,
          props,
        ),
      );
    });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      harness.hlsCalls.some((call) => call.src.includes("height=480")),
    ).toBe(true);
    const gear = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Settings"]',
    );
    expect(gear).not.toBeNull();
    await React.act(async () => {
      gear?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
    expect(harness.sheetProps.at(-1)?.open).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(NATIVE_SRC);
    expect(
      new Set(
        harness.hlsCalls
          .map((call) => call.src)
          .filter((src) => src.includes("master.m3u8")),
      ),
    ).toEqual(new Set([`${NATIVE_SRC}&height=480`]));
  });
});
