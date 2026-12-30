// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VideoPlayerProps } from "@/components/player/video-player";
import type { WatchUpNext } from "@/lib/watch-up-next";

vi.hoisted(() => {
  (
    globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

const harness = vi.hoisted(() => ({
  cinema: {
    cinemaMode: false,
    setCinemaMode: () => {},
  } as {
    cinemaMode: boolean;
    setCinemaMode: () => void;
  },
  nativePlay: vi.fn(),
}));

vi.mock("@/components/watch/watch-cinema-context", () => ({
  useWatchCinema: () => harness.cinema,
}));
vi.mock("@/lib/native-app", () => ({
  postToNativeApp: harness.nativePlay,
}));

import {
  PlayerProvider,
  usePlayerContext,
} from "@/components/player/player-context";
import { WatchPlayerMount } from "@/components/watch/watch-player-mount";

const VIDEO_ID = "dQw4w9WgXcQs";

const payload = {
  mode: "hls" as const,
  src: "/media/v/synthetic/master.m3u8",
  dash: "/media/v/synthetic/manifest.mpd",
};

function baseProps(
  overrides: Partial<VideoPlayerProps> = {},
): VideoPlayerProps {
  return {
    videoId: VIDEO_ID,
    payload,
    title: "Synthetic video",
    durationSeconds: 19,
    startAtSeconds: 7,
    upNext: null,
    captions: [],
    chapters: [],
    ...overrides,
  };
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

const probe = vi.hoisted(() => ({
  active: null as { props: VideoPlayerProps } | null,
}));

function ActiveProbe() {
  const { active } = usePlayerContext();
  probe.active = active;
  if (!active) return null;
  return React.createElement("div", {
    "data-ot-player-root": "",
    "data-ot-player-video-id": active.props.videoId,
  });
}

let host: HTMLDivElement;
let root: Root | null = null;

async function render(
  props: React.ComponentProps<typeof WatchPlayerMount>,
  includeProvider = true,
) {
  const element = includeProvider
    ? React.createElement(
        PlayerProvider,
        null,
        React.createElement(WatchPlayerMount, { key: props.videoId, ...props }),
        React.createElement(ActiveProbe),
      )
    : React.createElement(WatchPlayerMount, { key: props.videoId, ...props });
  await React.act(async () => {
    if (!root) root = createRoot(host);
    root.render(element);
  });
}

beforeEach(() => {
  harness.cinema = { cinemaMode: false, setCinemaMode: () => {} };
  harness.nativePlay.mockReset();
  probe.active = null;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = null;
});

afterEach(async () => {
  if (root) {
    await React.act(async () => root?.unmount());
    root = null;
  }
  host.remove();
});

describe("WatchPlayerMount late Up next", () => {
  it("marks only the late fallback as pending, then merges the target without changing payload, resume or cinema", async () => {
    const late = deferred<WatchUpNext | null>();
    const initialPayload = baseProps().payload;
    await render({
      ...baseProps(),
      isAuthed: false,
      lateUpNext: late.promise,
    });

    expect(probe.active?.props.upNext).toBeNull();
    expect(probe.active?.props.upNextPending).toBe(true);
    expect(probe.active?.props.payload).toBe(initialPayload);
    expect(probe.active?.props.startAtSeconds).toBe(7);

    const next = { href: "/watch?v=next0000001", title: "Next video" };
    await React.act(async () => {
      late.resolve(next);
      await Promise.resolve();
    });
    await React.act(async () => {
      await Promise.resolve();
    });

    expect(probe.active?.props.upNext).toEqual(next);
    expect(probe.active?.props.upNextPending).toBeUndefined();
    expect(probe.active?.props.payload).toBe(initialPayload);
    expect(probe.active?.props.startAtSeconds).toBe(7);

    harness.cinema = { cinemaMode: true, setCinemaMode: () => {} };
    await render({
      ...baseProps(),
      isAuthed: false,
      lateUpNext: late.promise,
    });
    expect(probe.active?.props.upNext).toEqual(next);
    expect(probe.active?.props.upNextPending).toBeUndefined();
    expect(probe.active?.props.payload).toBe(initialPayload);
    expect(probe.active?.props.startAtSeconds).toBe(7);
  });

  it("does not set upNextPending without a late fallback", async () => {
    await render({
      ...baseProps({ upNext: null }),
      isAuthed: false,
    });
    expect(probe.active?.props.upNext).toBeNull();
    expect(probe.active?.props.upNextPending).toBeUndefined();
    expect("upNextPending" in (probe.active?.props ?? {})).toBe(false);
  });

  it("clears pending when the late fallback resolves to no target", async () => {
    const late = deferred<WatchUpNext | null>();
    await render({
      ...baseProps(),
      isAuthed: false,
      lateUpNext: late.promise,
    });
    expect(probe.active?.props.upNextPending).toBe(true);

    await React.act(async () => {
      late.resolve(null);
      await Promise.resolve();
    });
    await React.act(async () => {
      await Promise.resolve();
    });
    expect(probe.active?.props.upNext).toBeNull();
    expect(probe.active?.props.upNextPending).toBeUndefined();
  });

  it("resets pending and never reuses a stale result when the late promise is replaced in place", async () => {
    const lateA = deferred<WatchUpNext | null>();
    await render({
      ...baseProps(),
      isAuthed: false,
      lateUpNext: lateA.promise,
    });
    const nextA = { href: "/watch?v=nextAAAAAA", title: "Old next" };
    await React.act(async () => {
      lateA.resolve(nextA);
      await Promise.resolve();
    });
    await React.act(async () => {
      await Promise.resolve();
    });
    expect(probe.active?.props.upNext).toEqual(nextA);
    expect(probe.active?.props.upNextPending).toBeUndefined();

    const lateB = deferred<WatchUpNext | null>();
    await render({
      ...baseProps(),
      isAuthed: false,
      lateUpNext: lateB.promise,
    });
    expect(probe.active?.props.upNext).toBeNull();
    expect(probe.active?.props.upNextPending).toBe(true);

    const nextB = { href: "/watch?v=nextBBBBBB", title: "New next" };
    await React.act(async () => {
      lateB.resolve(nextB);
      await Promise.resolve();
    });
    await React.act(async () => {
      await Promise.resolve();
    });
    expect(probe.active?.props.upNext).toEqual(nextB);
    expect(probe.active?.props.upNextPending).toBeUndefined();
  });

  it("ignores an old video's late result after route change", async () => {
    const lateA = deferred<WatchUpNext | null>();
    await render({
      ...baseProps({ videoId: "videoAAAAAA" }),
      isAuthed: false,
      lateUpNext: lateA.promise,
    });
    expect(probe.active?.props.videoId).toBe("videoAAAAAA");

    const nextB = { href: "/watch?v=videoBBBBBB", title: "B" };
    await render({
      ...baseProps({ videoId: "videoBBBBBB", upNext: nextB }),
      isAuthed: false,
    });
    expect(probe.active?.props.videoId).toBe("videoBBBBBB");

    await React.act(async () => {
      lateA.resolve({
        href: "/watch?v=videoAAAAAA_next",
        title: "Old A next",
      });
      await Promise.resolve();
    });
    await React.act(async () => {
      await Promise.resolve();
    });

    expect(probe.active?.props.videoId).toBe("videoBBBBBB");
    expect(probe.active?.props.upNext).toEqual(nextB);
    expect(probe.active?.props.upNextPending).toBeUndefined();
  });

  it("leaves the native app on its slot without creating a web active player", async () => {
    const late = deferred<WatchUpNext | null>();
    await render(
      {
        ...baseProps(),
        isAuthed: false,
        nativeApp: true,
        lateUpNext: late.promise,
      },
      true,
    );

    expect(probe.active).toBeNull();
    expect(harness.nativePlay).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "play",
        video: expect.objectContaining({ videoId: VIDEO_ID }),
      }),
    );
    await React.act(async () => {
      late.resolve({ href: "/watch?v=next0000001", title: "Next" });
      await Promise.resolve();
    });
    expect(probe.active).toBeNull();
  });
});
