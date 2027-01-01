// @vitest-environment jsdom
import { act, createElement, type RefObject, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useNativeAdapter } from "@/components/player/player-adapters";
import type { PlayerAdapter } from "@/components/player/player-types";
import { appliedUiVolume, uiVolumeToGain } from "@/lib/player-volume-gain";

const { remoteState } = vi.hoisted(() => ({ remoteState: { active: false } }));

vi.mock("@/hooks/use-remote-playback", () => ({
  useRemotePlayback: () => ({
    receiverAvailable: false,
    active: remoteState.active,
    pickerAlwaysOpens: false,
    prompt: () => Promise.resolve("dismissed" as const),
  }),
}));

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
  adapters: PlayerAdapter[];
  video: ReturnType<typeof fakeMedia>;
  audio: ReturnType<typeof fakeMedia> | null;
  root: Root;
  container: HTMLDivElement;
  externalVolume: () => number;
  setExternalFromParent: (n: number) => void;
  setMediaKey: (key: string) => void;
  replaceVideo: (next: ReturnType<typeof fakeMedia>) => void;
  replaceAudio: (next: ReturnType<typeof fakeMedia> | null) => void;
};

function mountHarness(opts: {
  split?: boolean;
  externalVolume?: number;
  initialElementVolume?: number;
  readOnlyVolume?: boolean;
  mediaKey?: string;
}): Harness {
  const video = fakeMedia("video", opts.initialElementVolume ?? 1);
  const audio = opts.split
    ? fakeMedia("audio", opts.initialElementVolume ?? 1)
    : null;
  if (opts.readOnlyVolume) {
    const lockVolume = (el: ReturnType<typeof fakeMedia>) => {
      const descriptor = Object.getOwnPropertyDescriptor(el, "volume");
      if (!descriptor?.get) throw new Error("fake volume descriptor missing");
      // iOS-like: the getter keeps reporting the hardware gain; JS writes
      // are accepted and ignored (no throw, no change).
      Object.defineProperty(el, "volume", {
        configurable: true,
        get: descriptor.get,
        set: () => {},
      });
    };
    lockVolume(video);
    if (audio) lockVolume(audio);
  }
  const videoRef: RefObject<HTMLVideoElement | null> = { current: video };
  const audioRef: RefObject<HTMLAudioElement | null> = { current: audio };
  const adapters: PlayerAdapter[] = [];
  let captured: PlayerAdapter | null = null;
  let external = opts.externalVolume ?? 0.85;
  let currentMediaKey = opts.mediaKey ?? "source-a";
  let setVolFromParent: ((n: number) => void) | null = null;
  let setMediaKeyFromParent: ((key: string) => void) | null = null;
  function Comp() {
    const [vol, setVol] = useState(external);
    const [mediaKey, setMediaKeyState] = useState(currentMediaKey);
    external = vol;
    currentMediaKey = mediaKey;
    setVolFromParent = setVol;
    setMediaKeyFromParent = setMediaKeyState;
    const adapter = useNativeAdapter({
      videoRef,
      audioRef,
      externalVolume: vol,
      setExternalVolume: setVol,
      mediaKey,
    });
    captured = adapter;
    adapters.push(adapter);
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
    adapters,
    video,
    audio,
    root,
    container,
    externalVolume: () => external,
    setExternalFromParent: (n: number) => {
      setVolFromParent?.(n);
    },
    setMediaKey: (key: string) => {
      setMediaKeyFromParent?.(key);
    },
    replaceVideo: (next) => {
      videoRef.current = next;
    },
    replaceAudio: (next) => {
      audioRef.current = next;
    },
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

describe("useNativeAdapter effective volume", () => {
  it("reports the stored UI level, not a fresh element's default gain of 1, before the first sync lands", async () => {
    harness = mountHarness({ externalVolume: 0.85 });
    await flushVolume();
    // Regression: the first render read el.volume (1) through the inverse
    // curve and reported a full-volume icon/slider while the element was
    // then synced to the stored 0.85 UI level. ArrowUp from that snapshot
    // therefore starts at 1 instead of the credible stored level.
    expect(harness.adapter().volume).toBeCloseTo(0.85, 5);
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.85), 5);
  });

  it("steps ArrowUp from the actual element level after the element is changed externally", async () => {
    harness = mountHarness({ externalVolume: 0.85 });
    await flushVolume();
    // An engine/browser/native control leaves the element quieter than the
    // stored preference. This is the user-visible case: the icon/slider
    // must follow the element, and the next ArrowUp must step from there —
    // not from a stale stored 0.85 down to a level based on the old value.
    act(() => {
      harness?.video.__setVolume(uiVolumeToGain(0.2));
    });
    await flushVolume();
    expect(harness.adapter().volume).toBeCloseTo(0.2, 5);
    expect(harness.adapter().muted ? 0 : harness.adapter().volume).toBeCloseTo(
      0.2,
      5,
    );
    act(() => {
      harness?.adapter().setVolume(0.25);
    });
    await flushVolume();
    expect(harness.externalVolume()).toBeCloseTo(0.25, 5);
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.25), 5);
  });

  it("repeated setVolume calls in one tick advance from the latest intent, not a stale snapshot", async () => {
    harness = mountHarness({ externalVolume: 0.1 });
    await flushVolume();
    const stale = harness.adapter();
    act(() => {
      stale.setVolume(0.15);
      stale.setVolume(0.2);
      stale.setVolume(0.25);
    });
    await flushVolume();
    expect(harness.externalVolume()).toBeCloseTo(0.25, 5);
    expect(harness.adapter().volume).toBeCloseTo(0.25, 5);
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.25), 5);
  });

  it("does not let a read-only element volume (iOS-like) report full when the stored level is lower", async () => {
    harness = mountHarness({
      externalVolume: 0.2,
      initialElementVolume: 1,
      readOnlyVolume: true,
    });
    await flushVolume();
    // iOS ignores JS volume writes; the element stays at gain 1. The
    // adapter must not read that back as UI 1 and then make ArrowUp a no-op
    // / ArrowDown jump from full. It should keep the stored UI level as the
    // credible starting point for keyboard steps.
    expect(harness.video.volume).toBe(1);
    expect(harness.adapter().volume).toBeCloseTo(0.2, 5);
  });

  it("split playback reports and steps from the companion audio element", async () => {
    harness = mountHarness({ split: true, externalVolume: 0.85 });
    await flushVolume();
    if (!harness.audio) throw new Error("split harness needs audio");
    expect(harness.adapter().volume).toBeCloseTo(0.85, 5);
    act(() => {
      harness?.audio?.__setVolume(uiVolumeToGain(0.3));
    });
    await flushVolume();
    expect(harness.adapter().volume).toBeCloseTo(0.3, 5);
    act(() => {
      harness?.adapter().setVolume(0.35);
    });
    await flushVolume();
    expect(harness.audio.volume).toBeCloseTo(uiVolumeToGain(0.35), 5);
  });

  it("a browser mute shows muted (level 0) until a visibility restore re-applies intent", async () => {
    harness = mountHarness({ externalVolume: 0.85 });
    await flushVolume();
    act(() => {
      harness?.video.__setMuted(true);
    });
    await flushVolume();
    // The icon follows the audible element: muted element -> muted icon,
    // level 0 (`muted ? 0 : volume` in chrome) — never the gain-1 readback
    // (UI 1) a muted element would report. Intent (unmuted) is untouched,
    // so the visibility restore re-applies it and playback is audible again.
    expect(harness.video.muted).toBe(true);
    expect(harness.adapter().muted).toBe(true);
    const levelUi = harness.adapter().muted ? 0 : harness.adapter().volume;
    expect(levelUi).toBe(0);
    expect(appliedUiVolume(1, 1)).toBe(1);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flushVolume();
    expect(harness.video.muted).toBe(false);
    expect(harness.adapter().muted).toBe(false);
    expect(harness.adapter().volume).toBeCloseTo(0.85, 5);
  });

  it("a parent-driven externalVolume change after the first sync still applies (mini/restore)", async () => {
    harness = mountHarness({ externalVolume: 0.85 });
    await flushVolume();
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.85), 5);
    // Parent restores a different level (mini-player bootstrap / cast
    // handoff set the parent state directly, bypassing adapter.setVolume).
    act(() => {
      harness?.setExternalFromParent(0.3);
    });
    await flushVolume();
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.3), 5);
    expect(harness.adapter().volume).toBeCloseTo(0.3, 5);
    expect(harness.externalVolume()).toBeCloseTo(0.3, 5);
  });

  it("external mute shows muted, external unmute shows audible — intent untouched", async () => {
    harness = mountHarness({ externalVolume: 0.85 });
    await flushVolume();
    // Viewer intent is unmuted. The element goes silent behind the
    // adapter's back: the icon must show muted (level 0), yet the
    // restore may re-apply intent on visibility/pageshow only.
    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(harness.adapter().muted).toBe(true);
    expect(harness.video.muted).toBe(true);
    // External unmute while the viewer intent is muted: icon follows the
    // element (audible — unmuted with its gain restored, as a real unmute
    // would leave it), but persisted intent must NOT be overwritten —
    // a later visibility restore must re-mute.
    act(() => {
      harness?.video.__setMuted(false);
      harness?.video.__setVolume(uiVolumeToGain(0.85));
    });
    await flushVolume();
    expect(harness.adapter().muted).toBe(false);
    // Visibility restore re-applies the (still muted) intent.
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flushVolume();
    expect(harness.video.muted).toBe(true);
    expect(harness.adapter().muted).toBe(true);
  });

  it("ratechange after an explicit mute stays muted and at the stored gain", async () => {
    harness = mountHarness({ externalVolume: 0.85 });
    await flushVolume();
    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(harness.adapter().muted).toBe(true);
    expect(harness.video.muted).toBe(true);

    act(() => {
      harness?.adapter().setPlaybackRate(2);
      harness?.video.dispatchEvent(new Event("ratechange"));
    });
    await flushVolume();

    expect(harness.video.muted).toBe(true);
    expect(harness.adapter().muted).toBe(true);
    expect(harness.adapter().playbackRate).toBe(2);
    // Muted writes zero the gain (original companion behaviour); the
    // stored UI level is retained for unmute, not written to the element.
    expect(harness.video.volume).toBe(0);
    expect(harness.adapter().volume).toBeCloseTo(0.85, 5);
    expect(harness.externalVolume()).toBeCloseTo(0.85, 5);
  });

  it("ratechange preserves an external audible level while remapping gain for the new rate", async () => {
    harness = mountHarness({ externalVolume: 0.85 });
    await flushVolume();
    act(() => {
      harness?.video.__setVolume(uiVolumeToGain(0.2));
    });
    await flushVolume();
    expect(harness.adapter().volume).toBeCloseTo(0.2, 5);

    act(() => {
      harness?.adapter().setPlaybackRate(2);
      harness?.video.dispatchEvent(new Event("ratechange"));
    });
    await flushVolume();

    expect(harness.video.muted).toBe(false);
    // At 2x the adapter applies uiVolumeToGain(.2) * attenuation(2), whose
    // applied UI readback is .2. The stale stored prop must not restore .85.
    expect(harness.adapter().volume).toBeCloseTo(0.2, 5);
    expect(harness.externalVolume()).toBeCloseTo(0.85, 5);
  });

  it("canplay after replacing the video element applies current intent and stored volume", async () => {
    harness = mountHarness({ externalVolume: 0.85 });
    await flushVolume();
    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(harness.video.muted).toBe(true);

    const replacement = fakeMedia("video");
    replacement.__setVolume(1);
    act(() => {
      harness?.replaceVideo(replacement);
      harness?.setMediaKey("source-b");
    });
    await flushVolume();
    act(() => {
      replacement.dispatchEvent(new Event("canplay"));
    });
    await flushVolume();

    expect(replacement.muted).toBe(true);
    expect(harness.adapter().muted).toBe(true);
    expect(replacement.volume).toBe(0);
    expect(harness.externalVolume()).toBeCloseTo(0.85, 5);
  });

  it("source swap to an audible replacement keeps the unmuted stored level", async () => {
    harness = mountHarness({ externalVolume: 0.48 });
    await flushVolume();
    expect(harness.video.muted).toBe(false);

    const replacement = fakeMedia("video");
    replacement.__setVolume(1);
    act(() => {
      harness?.replaceVideo(replacement);
      harness?.setMediaKey("source-b");
    });
    await flushVolume();
    act(() => {
      replacement.dispatchEvent(new Event("canplay"));
    });
    await flushVolume();

    expect(replacement.muted).toBe(false);
    expect(replacement.volume).toBeCloseTo(uiVolumeToGain(0.48), 5);
    expect(harness.adapter().volume).toBeCloseTo(0.48, 5);
  });

  it("mute then unmute restores the externally heard level, not the stored prop", async () => {
    harness = mountHarness({ externalVolume: 0.85 });
    await flushVolume();
    // Engine/browser left the audible output at UI 0.20 while the stored
    // preference remains 0.85.
    act(() => {
      harness?.video.__setVolume(uiVolumeToGain(0.2));
    });
    await flushVolume();
    expect(harness.adapter().volume).toBeCloseTo(0.2, 5);
    expect(harness.externalVolume()).toBeCloseTo(0.85, 5);

    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(harness.video.muted).toBe(true);
    expect(harness.adapter().muted).toBe(true);

    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    // Unmute returns to the level heard immediately before muting — no
    // jump to the stale stored 0.85.
    expect(harness.video.muted).toBe(false);
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.2), 5);
    expect(harness.adapter().volume).toBeCloseTo(0.2, 5);
    expect(harness.externalVolume()).toBeCloseTo(0.2, 5);
  });

  it("a genuine parent volume update during mute replaces the remembered restore level", async () => {
    harness = mountHarness({ externalVolume: 0.85 });
    await flushVolume();
    act(() => {
      harness?.video.__setVolume(uiVolumeToGain(0.2));
    });
    await flushVolume();
    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(harness.video.muted).toBe(true);

    // Parent (mini/restore) genuinely changes the preference while muted.
    act(() => {
      harness?.setExternalFromParent(0.6);
    });
    await flushVolume();
    expect(harness.video.muted).toBe(true);
    expect(harness.externalVolume()).toBeCloseTo(0.6, 5);

    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(harness.video.muted).toBe(false);
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.6), 5);
    expect(harness.adapter().volume).toBeCloseTo(0.6, 5);
    expect(harness.externalVolume()).toBeCloseTo(0.6, 5);
  });

  it("zero-volume unmute restores the remembered positive level", async () => {
    harness = mountHarness({ externalVolume: 0.48 });
    await flushVolume();
    act(() => {
      harness?.adapter().setVolume(0);
    });
    await flushVolume();
    expect(harness.video.muted).toBe(true);
    expect(harness.adapter().muted).toBe(true);
    expect(harness.externalVolume()).toBe(0);
    act(() => {
      harness?.adapter().toggleMuted();
    });
    await flushVolume();
    expect(harness.video.muted).toBe(false);
    expect(harness.video.volume).toBeCloseTo(uiVolumeToGain(0.48), 5);
    expect(harness.adapter().volume).toBeCloseTo(0.48, 5);
    expect(harness.externalVolume()).toBeCloseTo(0.48, 5);
  });
});
