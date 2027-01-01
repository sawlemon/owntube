// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useNativeAdapter } from "@/components/player/player-adapters";
import { usePlayerKeyboardShortcuts } from "@/components/player/player-keyboard";
import type { PlayerAdapter } from "@/components/player/player-types";
import { uiVolumeToGain } from "@/lib/player-volume-gain";

/**
 * Real adapter + real keyboard hook in one tree. Two ArrowUp keydowns are
 * dispatched inside a single `act()` with no flush/render between them —
 * the exact rapid-repeat case. The second press must step from the level
 * the first press actually applied to the element, not a stale snapshot.
 */

const { remoteState } = vi.hoisted(() => ({ remoteState: { active: false } }));

vi.mock("@/hooks/use-remote-playback", () => ({
  useRemotePlayback: () => ({
    receiverAvailable: false,
    active: remoteState.active,
    pickerAlwaysOpens: false,
    prompt: () => Promise.resolve("dismissed" as const),
  }),
}));

/** Media element with async `volumechange` (as in browsers). */
function fakeMedia(kind: "video" | "audio", initialVolume = 1) {
  const el = document.createElement(kind) as HTMLVideoElement & {
    __setMuted(next: boolean): void;
    __setVolume(next: number): void;
  };
  let muted = false;
  let volume = initialVolume;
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
  el.play = () => Promise.resolve();
  el.pause = () => {};
  el.__setMuted = (next: boolean) => {
    el.muted = next;
  };
  el.__setVolume = (next: number) => {
    el.volume = next;
  };
  return el;
}

async function flushVolume(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

type Harness = {
  adapter: () => PlayerAdapter;
  video: ReturnType<typeof fakeMedia>;
  audio: ReturnType<typeof fakeMedia> | null;
  externalVolume: () => number;
  root: Root;
  container: HTMLDivElement;
};

function mountHarness(
  opts: { split?: boolean; externalVolume?: number } = {},
): Harness {
  const video = fakeMedia("video");
  const audio = opts.split ? fakeMedia("audio") : null;
  const videoRef = { current: video };
  const audioRef = { current: audio };
  const shellRef = { current: null as HTMLDivElement | null };
  let captured: PlayerAdapter | null = null;
  let external = opts.externalVolume ?? 0.85;
  function Comp() {
    const [vol, setVol] = useState(external);
    external = vol;
    const adapter = useNativeAdapter({
      videoRef,
      audioRef,
      externalVolume: vol,
      setExternalVolume: setVol,
    });
    captured = adapter;
    usePlayerKeyboardShortcuts({
      adapter,
      shellRef,
      fsActive: false,
      settingsOpen: false,
      cinemaMode: false,
      ping: () => {},
      toggleFs: () => {},
      onExitCinema: () => {},
      onToggleCinema: () => {},
      globalShortcuts: true,
    });
    return createElement("div", {
      ref: shellRef,
      tabIndex: 0,
      "data-shell": true,
    });
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(Comp));
  });
  const shell = container.querySelector("[data-shell]") as HTMLElement;
  act(() => {
    shell.focus();
  });
  return {
    adapter: () => captured as PlayerAdapter,
    video,
    audio,
    externalVolume: () => external,
    root,
    container,
  };
}

function arrowUp(): void {
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }),
  );
}
function arrowDown(): void {
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
  );
}

let harness: Harness | null = null;

afterEach(() => {
  harness?.root.unmount();
  harness?.container.remove();
  harness = null;
  remoteState.active = false;
  vi.restoreAllMocks();
});

describe("Arrow volume keys step from the live element level", () => {
  it("two ArrowUp keydowns in one tick step 0.85 -> 0.90 -> 0.95", async () => {
    harness = mountHarness({});
    await flushVolume();
    expect(harness.adapter().volume).toBeCloseTo(0.85, 5);
    act(() => {
      arrowUp();
      arrowUp();
    });
    await flushVolume();
    expect(harness.externalVolume()).toBeCloseTo(0.95, 5);
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.95), 5);
    expect(harness.adapter().volume).toBeCloseTo(0.95, 5);
  });

  it("two ArrowDown keydowns in one tick step down cumulatively", async () => {
    harness = mountHarness({});
    await flushVolume();
    act(() => {
      arrowDown();
      arrowDown();
    });
    await flushVolume();
    expect(harness.externalVolume()).toBeCloseTo(0.75, 5);
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.75), 5);
  });

  it("ArrowUp after an external gain drop steps from the element, in the same tick", async () => {
    harness = mountHarness({});
    await flushVolume();
    act(() => {
      harness?.video.__setVolume(uiVolumeToGain(0.2));
    });
    // No flush/render between the external drop and the keypress.
    act(() => {
      arrowUp();
    });
    await flushVolume();
    expect(harness.externalVolume()).toBeCloseTo(0.25, 5);
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.25), 5);
  });

  it("split playback: two ArrowUp in one tick step the companion", async () => {
    harness = mountHarness({ split: true });
    await flushVolume();
    if (!harness.audio) throw new Error("split harness needs audio");
    act(() => {
      arrowUp();
      arrowUp();
    });
    await flushVolume();
    expect(harness.audio.volume).toBeCloseTo(uiVolumeToGain(0.95), 5);
    expect(harness.externalVolume()).toBeCloseTo(0.95, 5);
  });
});
