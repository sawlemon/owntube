// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (
    globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

// Callback-routing test with a fake hls.js + fake XHR (no live network).
// The fake reproduces the installed 1.6.16 payload shape — `response.code`
// plus the XHR in `networkDetails.responseText` — so it proves the hook
// routes a manifest refusal to the typed denial. It does NOT prove the
// one-request count: that is the fake's own single `loadSource` call.
// Real hls.js retry behaviour (verified in the installed dist: the default
// manifest policy's `retryForHttpStatus` excludes 400–499, so 403/429 get
// no retry) needs the real loader against a loopback server.
const h = vi.hoisted(() => {
  type Spec = { status: number; statusText: string; body: string };
  type ErrorData = {
    type?: string;
    details?: string;
    fatal?: boolean;
    response?: { code?: number; data?: unknown; text?: string; url?: string };
    networkDetails?: unknown;
  };
  const instances: FakeHls[] = [];
  const requests: string[] = [];
  let spec: Spec = { status: 403, statusText: "Forbidden", body: "" };

  class StubXHR {
    url = "";
    readyState = 0;
    status = 0;
    statusText = "";
    response: unknown = "";
    responseText = "";
    responseType = "";
    responseURL = "";
    onreadystatechange: (() => void) | null = null;
    onprogress: (() => void) | null = null;
    open(_method: string, url: string) {
      this.url = url;
      this.responseURL = url;
    }
    setRequestHeader() {}
    send() {
      requests.push(this.url);
      this.status = spec.status;
      this.statusText = spec.statusText;
      this.response = spec.body;
      this.responseText = spec.body;
      this.readyState = 4;
      setTimeout(() => this.onreadystatechange?.(), 0);
    }
    abort() {}
    getAllResponseHeaders() {
      return "";
    }
  }

  class FakeHls {
    static Events = {
      ERROR: "hlsError",
      MANIFEST_PARSED: "hlsManifestParsed",
      LEVEL_SWITCHED: "hlsLevelSwitched",
      AUDIO_TRACKS_UPDATED: "hlsAudioTracksUpdated",
      AUDIO_TRACK_SWITCHED: "hlsAudioTrackSwitched",
    };
    static ErrorTypes = {
      MEDIA_ERROR: "mediaError",
      NETWORK_ERROR: "networkError",
    };
    static ErrorDetails = {
      MANIFEST_LOAD_ERROR: "manifestLoadError",
    };
    static isSupported() {
      return true;
    }
    static version = "fake-1.6.16";
    listeners = new Map<string, Array<(e: string, d: never) => void>>();
    levels: Array<{ width: number; height: number }> = [];
    currentLevel = -1;
    audioTracks: unknown[] = [];
    audioTrack = -1;
    bandwidthEstimate = 5_000_000;
    autoLevelEnabled = true;
    recoveries = 0;
    constructor() {
      instances.push(this);
    }
    on(event: string, cb: (e: string, d: never) => void) {
      const list = this.listeners.get(event) ?? [];
      list.push(cb);
      this.listeners.set(event, list);
    }
    emit(event: string, data: unknown) {
      for (const cb of this.listeners.get(event) ?? []) {
        (cb as (e: string, d: unknown) => void)("evt", data);
      }
    }
    loadSource(url: string) {
      const xhr = new StubXHR();
      xhr.open("GET", url);
      xhr.onreadystatechange = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          this.levels = [{ width: 640, height: 360 }];
          this.currentLevel = 0;
          this.emit(FakeHls.Events.MANIFEST_PARSED, { levels: this.levels });
        } else {
          this.emit(FakeHls.Events.ERROR, {
            type: "networkError",
            details: "manifestLoadError",
            fatal: true,
            response: {
              url,
              data: undefined,
              code: xhr.status,
              text: xhr.statusText,
            },
            networkDetails: xhr,
          } satisfies ErrorData);
        }
      };
      xhr.send();
    }
    attachMedia() {}
    destroy() {}
    recoverMediaError() {
      this.recoveries += 1;
    }
    swapAudioCodec() {}
  }

  return {
    instances,
    requests,
    StubXHR,
    FakeHls,
    serve(status: number, statusText: string, body: string) {
      spec = { status, statusText, body };
      requests.length = 0;
      instances.length = 0;
    },
  };
});

vi.mock("hls.js", () => ({ default: h.FakeHls }));

import { useHlsVodPlayback } from "@/hooks/use-hls-vod-playback";
import { AUTOPLAY_MUTED_EVENT } from "@/lib/autoplay-muted";
import type { PlaybackDenial } from "@/lib/playback-denial";

const SRC = "/media/v/SyntheticA1/master.m3u8?exp=1&sig=synthetic";

function Harness({
  onError,
  autoPlay = false,
  soundOnAutoplay,
  sourceResumePlaying,
}: {
  onError: (denial?: PlaybackDenial) => void;
  autoPlay?: boolean;
  soundOnAutoplay?: boolean;
  sourceResumePlaying?: boolean;
}) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  useHlsVodPlayback(
    videoRef,
    SRC,
    SRC,
    undefined,
    autoPlay,
    onError,
    undefined,
    sourceResumePlaying,
    soundOnAutoplay,
  );
  return React.createElement("video", { ref: videoRef });
}

let host: HTMLDivElement | null = null;
let root: Root | null = null;

async function waitFor(predicate: () => boolean, timeoutMs = 3000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function mount(
  errors: Array<PlaybackDenial | undefined>,
  opts?: {
    autoPlay?: boolean;
    soundOnAutoplay?: boolean;
    sourceResumePlaying?: boolean;
  },
) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await React.act(async () => {
    root?.render(
      React.createElement(Harness, {
        onError: (denial) => errors.push(denial),
        autoPlay: opts?.autoPlay ?? false,
        soundOnAutoplay: opts?.soundOnAutoplay,
        sourceResumePlaying: opts?.sourceResumePlaying,
      }),
    );
  });
}

function watchVideo(): HTMLVideoElement {
  const el = host?.querySelector("video");
  if (!el) throw new Error("no video element");
  return el as HTMLVideoElement;
}

/**
 * Install a play() that refuses unmuted, allows muted, and counts calls.
 * On the prototype, before mount: the non-Watch retry effect calls play()
 * on mount and jsdom's own returns undefined.
 */
function stubPolicyPlay() {
  let plays = 0;
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(
    function (this: HTMLMediaElement) {
      plays += 1;
      return this.muted
        ? Promise.resolve()
        : Promise.reject(
            Object.assign(new Error("nope"), { name: "NotAllowedError" }),
          );
    },
  );
  return () => plays;
}

beforeEach(() => {
  vi.stubGlobal("MediaSource", class MediaSource {});
  vi.stubGlobal("XMLHttpRequest", h.StubXHR);
  vi.spyOn(window.HTMLMediaElement.prototype, "load").mockImplementation(
    () => {},
  );
  vi.spyOn(HTMLVideoElement.prototype, "canPlayType").mockReturnValue("");
});

afterEach(async () => {
  if (root) {
    await React.act(async () => root?.unmount());
  }
  root = null;
  host?.remove();
  host = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useHlsVodPlayback sound-on Watch driver", () => {
  it("sourceResumePlaying=true with autoPlay=false: one sound-on attempt, no muted event", async () => {
    h.serve(
      200,
      "OK",
      "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\n360.m3u8\n",
    );
    const errors: Array<PlaybackDenial | undefined> = [];
    const plays = stubPolicyPlay();
    await mount(errors, {
      autoPlay: false,
      soundOnAutoplay: true,
      sourceResumePlaying: true,
    });
    const el = watchVideo();
    // Real metadata is the Watch driver: fire it once, as hls.js would.
    Object.defineProperty(el, "readyState", {
      configurable: true,
      get: () => 4,
    });
    const mutedEvents: string[] = [];
    el.addEventListener(AUTOPLAY_MUTED_EVENT, (e) => mutedEvents.push(e.type));
    await React.act(async () => {
      el.dispatchEvent(new Event("loadedmetadata"));
      // Let the microtask play() rejection settle.
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(plays()).toBe(1);
    expect(el.muted).toBe(false);
    expect(mutedEvents).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("non-Watch keeps the muted fallback (control)", async () => {
    h.serve(
      200,
      "OK",
      "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\n360.m3u8\n",
    );
    const errors: Array<PlaybackDenial | undefined> = [];
    const plays = stubPolicyPlay();
    // autoPlay off: the mount retry effect stays inert, so the fallback
    // (and its event) belongs to the dispatched loadedmetadata below.
    await mount(errors, {
      autoPlay: false,
      soundOnAutoplay: false,
      sourceResumePlaying: true,
    });
    const el = watchVideo();
    Object.defineProperty(el, "readyState", {
      configurable: true,
      get: () => 4,
    });
    const mutedEvents: string[] = [];
    el.addEventListener(AUTOPLAY_MUTED_EVENT, (e) => mutedEvents.push(e.type));
    await React.act(async () => {
      el.dispatchEvent(new Event("loadedmetadata"));
      await new Promise((r) => setTimeout(r, 0));
    });
    // applyStartAndPlay attempts; the fallback mutes and announces.
    expect(plays()).toBeGreaterThanOrEqual(1);
    expect(el.muted).toBe(true);
    expect(mutedEvents).toContain(AUTOPLAY_MUTED_EVENT);
  });
});

describe("useHlsVodPlayback manifest refusal handling", () => {
  it("routes a bot-check refusal to blocked (fake loader: single call)", async () => {
    h.serve(403, "Forbidden", JSON.stringify({ error: "bot-check" }));
    const errors: Array<PlaybackDenial | undefined> = [];
    await mount(errors);
    await waitFor(() => errors.length > 0);
    expect(errors).toEqual(["blocked"]);
    // One call here is the fake's own loadSource, not a retry proof.
    expect(h.requests).toHaveLength(1);
  });

  it("routes a manifest 429 to rate-limited (fake loader: single call)", async () => {
    h.serve(429, "Too Many Requests", "slow down");
    const errors: Array<PlaybackDenial | undefined> = [];
    await mount(errors);
    await waitFor(() => errors.length > 0);
    expect(errors).toEqual(["rate-limited"]);
    expect(h.requests).toHaveLength(1);
  });

  it("keeps a plain bad-signature 403 generic", async () => {
    h.serve(403, "Forbidden", "bad signature");
    const errors: Array<PlaybackDenial | undefined> = [];
    await mount(errors);
    await waitFor(() => errors.length > 0);
    expect(errors).toEqual([undefined]);
    expect(h.requests).toHaveLength(1);
  });

  it("recovers fatal media errors first, then reports generic (never typed)", async () => {
    h.serve(
      200,
      "OK",
      "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\n360.m3u8\n",
    );
    const errors: Array<PlaybackDenial | undefined> = [];
    await mount(errors);
    await waitFor(() => h.instances.length > 0);
    const instance = h.instances[h.instances.length - 1];
    const mediaError = {
      type: "mediaError",
      details: "bufferStalledError",
      fatal: true,
      // Even a refusal-shaped body must stay generic off the manifest path.
      response: { code: 403, data: JSON.stringify({ error: "bot-check" }) },
    };
    await React.act(async () => {
      instance.emit("hlsError", mediaError);
    });
    expect(errors).toEqual([]);
    expect(instance.recoveries).toBe(1);
    await React.act(async () => {
      instance.emit("hlsError", mediaError);
    });
    expect(errors).toEqual([]);
    expect(instance.recoveries).toBe(2);
    await React.act(async () => {
      instance.emit("hlsError", mediaError);
    });
    expect(errors).toEqual([undefined]);
  });
});
