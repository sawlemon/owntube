// @vitest-environment jsdom
import { act, createElement, type RefObject, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useNativeAdapter } from "@/components/player/player-adapters";
import type { PlayerAdapter } from "@/components/player/player-types";
import {
  AUTOPLAY_MUTED_EVENT,
  isAutoplayMuted,
  retryAutoplayMuted,
} from "@/lib/autoplay-muted";

const { remoteState } = vi.hoisted(() => ({ remoteState: { active: false } }));

vi.mock("@/hooks/use-remote-playback", () => ({
  useRemotePlayback: () => ({
    receiverAvailable: false,
    active: remoteState.active,
    pickerAlwaysOpens: false,
    prompt: () => Promise.resolve("dismissed" as const),
  }),
}));

/**
 * A media element faithful to browsers: `muted`/`volume` setters queue a
 * `volumechange` event asynchronously (never synchronously), and the event
 * carries no payload — handlers must read the element's current state.
 */
function fakeMedia(kind: "video" | "audio") {
  const el = document.createElement(kind) as HTMLVideoElement & {
    __setMuted(next: boolean): void;
    __setVolume(next: number): void;
    __setPlayImpl(impl: () => Promise<void>): void;
  };
  let muted = false;
  let volume = 1;
  let playImpl: () => Promise<void> = () => Promise.resolve();
  const queueVolumeChange = () =>
    queueMicrotask(() => el.dispatchEvent(new Event("volumechange")));
  Object.defineProperty(el, "muted", {
    configurable: true,
    get: () => muted,
    set: (next: boolean) => {
      if (muted === next) return;
      muted = next;
      queueVolumeChange();
    },
  });
  Object.defineProperty(el, "volume", {
    configurable: true,
    get: () => volume,
    set: (next: number) => {
      const clamped = Math.min(1, Math.max(0, next));
      if (volume === clamped) return;
      volume = clamped;
      queueVolumeChange();
    },
  });
  Object.defineProperty(el, "playbackRate", {
    configurable: true,
    writable: true,
    value: 1,
  });
  Object.defineProperty(el, "paused", { configurable: true, get: () => false });
  Object.defineProperty(el, "readyState", { configurable: true, get: () => 4 });
  el.play = () => playImpl();
  el.pause = () => {};
  el.__setMuted = (next: boolean) => {
    el.muted = next;
  };
  el.__setVolume = (next: number) => {
    el.volume = next;
  };
  el.__setPlayImpl = (impl: () => Promise<void>) => {
    playImpl = impl;
  };
  return el;
}

/** Let queued `volumechange` microtasks (and the state updates they drive) land. */
async function flushVolume(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

type Harness = {
  adapter: () => PlayerAdapter;
  video: ReturnType<typeof fakeMedia>;
  audio: ReturnType<typeof fakeMedia> | null;
  root: Root;
  container: HTMLDivElement;
};

function mountHarness(opts: {
  split?: boolean;
  externalVolume?: number;
  followElementMute?: boolean;
  initialMuted?: boolean;
}): Harness {
  const video = fakeMedia("video");
  const audio = opts.split ? fakeMedia("audio") : null;
  const videoRef: RefObject<HTMLVideoElement | null> = { current: video };
  const audioRef: RefObject<HTMLAudioElement | null> = { current: audio };
  let captured: PlayerAdapter | null = null;
  function Comp() {
    const [vol, setVol] = useState(opts.externalVolume ?? 0.48);
    const adapter = useNativeAdapter({
      videoRef,
      audioRef,
      externalVolume: vol,
      setExternalVolume: setVol,
      initialMuted: opts.initialMuted,
      followElementMute: opts.followElementMute,
    });
    captured = adapter;
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(Comp));
  });
  return {
    adapter: () => captured as PlayerAdapter,
    video,
    audio,
    root,
    container,
  };
}

let harness: Harness | null = null;

afterEach(() => {
  harness?.root.unmount();
  harness?.container.remove();
  harness = null;
  remoteState.active = false;
  vi.restoreAllMocks();
});

describe("useNativeAdapter mute sync", () => {
  // The reported bug: normal Watch shows the muted icon while audible; the
  // first click mutes the audio but the icon doesn't change; the second
  // click unmutes both. Root cause: an external unmute cleared the
  // autoplay-muted bookkeeping without syncing the adapter's muted state,
  // so the icon and the element disagreed until the next toggleMuted.
  it("keeps the icon synced when the element is unmuted externally after autoplay-muted", async () => {
    harness = mountHarness({});
    const { video } = harness;
    await flushVolume();
    // Browser refused unmuted autoplay: element muted behind the adapter.
    video.__setMuted(true);
    act(() => {
      video.dispatchEvent(new Event(AUTOPLAY_MUTED_EVENT));
    });
    await flushVolume();
    expect(harness.adapter().muted).toBe(true);
    expect(harness.adapter().autoplayMuted).toBe(true);
    // Something outside the adapter unmutes the audible element (the
    // adapter's own restore, a browser, or an engine). The volumechange
    // clears the autoplay bookkeeping — and must sync the shown mute too.
    act(() => {
      video.__setMuted(false);
    });
    await flushVolume();
    expect(harness.adapter().muted).toBe(false);
    expect(harness.adapter().autoplayMuted).toBe(false);
    expect(isAutoplayMuted(video)).toBe(false);
    // First click on the mute control mutes element AND icon together.
    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(video.muted).toBe(true);
    expect(harness.adapter().muted).toBe(true);
    // Second click unmutes both.
    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(video.muted).toBe(false);
    expect(harness.adapter().muted).toBe(false);
  });

  it("ignores a stale autoplay-muted event that lands after the element went audible", async () => {
    harness = mountHarness({});
    const { video } = harness;
    await flushVolume();
    // The retry's play() is still pending when the element becomes audible
    // again (behind the adapter's back, bookkeeping intact), then play()
    // resolves and the retry dispatches its event late.
    let resolvePlay: (() => void) | null = null;
    const settlePlay = () => {
      resolvePlay?.();
    };
    video.__setPlayImpl(
      () =>
        new Promise<void>((resolve) => {
          resolvePlay = resolve;
        }),
    );
    const playPromise = retryAutoplayMuted(video);
    expect(video.muted).toBe(true);
    await flushVolume();
    act(() => {
      video.__setMuted(false);
    });
    await flushVolume();
    settlePlay();
    await playPromise;
    await flushVolume();
    expect(video.muted).toBe(false);
    expect(harness.adapter().muted).toBe(false);
    expect(harness.adapter().autoplayMuted).toBe(false);
    expect(isAutoplayMuted(video)).toBe(false);
  });

  it("still shows the tap-to-unmute prompt for genuine autoplay fallback", async () => {
    harness = mountHarness({});
    const { video } = harness;
    await flushVolume();
    await retryAutoplayMuted(video);
    await flushVolume();
    expect(video.muted).toBe(true);
    expect(harness.adapter().muted).toBe(true);
    expect(harness.adapter().autoplayMuted).toBe(true);
    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(video.muted).toBe(false);
    expect(harness.adapter().muted).toBe(false);
    expect(harness.adapter().autoplayMuted).toBe(false);
    expect(isAutoplayMuted(video)).toBe(false);
  });

  it("preserves an intentional mute across an unrelated volumechange", async () => {
    harness = mountHarness({});
    const { video } = harness;
    await flushVolume();
    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(harness.adapter().muted).toBe(true);
    expect(video.muted).toBe(true);
    // A gain-only change while intentionally muted must not flip the icon.
    act(() => {
      video.__setVolume(0.5);
    });
    await flushVolume();
    expect(harness.adapter().muted).toBe(true);
    expect(video.muted).toBe(true);
    expect(harness.adapter().autoplayMuted).toBe(false);
  });

  it("syncs the icon when volume is dragged to zero and back (setVolume)", async () => {
    harness = mountHarness({});
    const { video } = harness;
    await flushVolume();
    act(() => {
      harness?.adapter().setVolume(0);
    });
    await flushVolume();
    expect(video.muted).toBe(true);
    expect(harness.adapter().muted).toBe(true);
    act(() => {
      harness?.adapter().setVolume(0.48);
    });
    await flushVolume();
    expect(video.muted).toBe(false);
    expect(harness.adapter().muted).toBe(false);
  });

  it("follows the audible output in split playback (companion audio)", async () => {
    harness = mountHarness({ split: true });
    const { video, audio } = harness;
    if (!audio) throw new Error("split harness needs audio");
    await flushVolume();
    // Fallback mutes the video element; the companion is synced muted too.
    video.__setMuted(true);
    audio.__setMuted(true);
    act(() => {
      video.dispatchEvent(new Event(AUTOPLAY_MUTED_EVENT));
    });
    await flushVolume();
    expect(harness.adapter().autoplayMuted).toBe(true);
    expect(harness.adapter().muted).toBe(true);
    // Companion becomes audible (the video track itself stays muted): the
    // icon follows the output the viewer actually hears.
    act(() => {
      audio.__setMuted(false);
    });
    await flushVolume();
    expect(harness.adapter().muted).toBe(false);
    expect(harness.adapter().autoplayMuted).toBe(false);
    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(audio.muted).toBe(true);
    expect(harness.adapter().muted).toBe(true);
  });

  it("keeps shorts followElementMute behavior", async () => {
    harness = mountHarness({ followElementMute: true, initialMuted: true });
    const { video } = harness;
    await flushVolume();
    act(() => {
      video.__setMuted(false);
    });
    await flushVolume();
    expect(harness.adapter().muted).toBe(false);
    expect(harness.adapter().autoplayMuted).toBe(false);
  });
});
