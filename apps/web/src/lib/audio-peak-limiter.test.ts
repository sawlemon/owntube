import { afterEach, describe, expect, it, vi } from "vitest";
import {
  __resetPeakLimiterForTests,
  attachPeakLimiter,
  isSameOriginMediaSrc,
} from "@/lib/audio-peak-limiter";

const ORIGIN = "https://owntube.example";

describe("isSameOriginMediaSrc", () => {
  it("accepts MSE blob URLs (hls.js, untainted)", () => {
    expect(isSameOriginMediaSrc(`blob:${ORIGIN}/abc-123`, ORIGIN)).toBe(true);
  });

  it("accepts same-origin proxy URLs", () => {
    expect(isSameOriginMediaSrc(`${ORIGIN}/media/s/abc/t/v137`, ORIGIN)).toBe(
      true,
    );
    expect(isSameOriginMediaSrc("/yt-hls?url=x", ORIGIN)).toBe(true);
  });

  it("rejects cross-origin direct URLs (would silence via Web Audio)", () => {
    expect(
      isSameOriginMediaSrc("https://r1.googlevideo.com/videoplayback", ORIGIN),
    ).toBe(false);
  });

  it("rejects empty / missing sources and unknown origins", () => {
    expect(isSameOriginMediaSrc("", ORIGIN)).toBe(false);
    expect(isSameOriginMediaSrc(null, ORIGIN)).toBe(false);
    expect(isSameOriginMediaSrc(undefined, ORIGIN)).toBe(false);
    expect(isSameOriginMediaSrc(`${ORIGIN}/x.mp4`, "")).toBe(false);
  });
});

describe("attachPeakLimiter auto-resume", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("resumes a suspended context while a wired element plays, not while paused", () => {
    const listeners = new Map<string, () => void>();
    const on = (prefix: string) => (type: string, fn: () => void) =>
      listeners.set(prefix + type, fn);
    const node = () => ({
      connect: vi.fn(),
      threshold: {},
      knee: {},
      ratio: {},
      attack: {},
      release: {},
    });
    let ctx: { state: string; resume: ReturnType<typeof vi.fn> } | null = null;
    class FakeContext {
      state = "running";
      destination = {};
      resume = vi.fn(async () => {});
      addEventListener = on("ctx:");
      createMediaElementSource = node;
      createDynamicsCompressor = node;
      constructor() {
        ctx = this;
      }
    }
    vi.stubGlobal("window", {
      addEventListener: on("win:"),
      AudioContext: FakeContext,
    });
    vi.stubGlobal("document", {
      addEventListener: on("doc:"),
      visibilityState: "visible",
    });
    __resetPeakLimiterForTests();
    const el = {
      currentSrc: `blob:${ORIGIN}/x`,
      paused: false,
      isConnected: true,
    } as unknown as HTMLMediaElement;
    expect(attachPeakLimiter(el)).toBe(true);
    if (!ctx) throw new Error("no context");
    const c = ctx as { state: string; resume: ReturnType<typeof vi.fn> };
    c.resume.mockClear();

    // Hidden tab: the browser suspends the context; coming back resumes it.
    c.state = "suspended";
    listeners.get("doc:visibilitychange")?.();
    expect(c.resume).toHaveBeenCalledTimes(1);
    listeners.get("ctx:statechange")?.();
    expect(c.resume).toHaveBeenCalledTimes(2);

    // Paused on purpose: stays suspended.
    (el as { paused: boolean }).paused = true;
    listeners.get("win:keydown")?.();
    expect(c.resume).toHaveBeenCalledTimes(2);
  });
});
