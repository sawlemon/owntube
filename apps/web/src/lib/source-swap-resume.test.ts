import { describe, expect, it } from "vitest";
import {
  captureSourceResume,
  type PlaybackSource,
  resumeIntentForSource,
  type SourceResumeIntent,
} from "@/lib/source-swap-resume";

const hlsOnly = (url: string): PlaybackSource => ({ hls: url, dash: null });
const dashSource = (url: string): PlaybackSource => ({ hls: "", dash: url });
const media = (currentTime: number, paused: boolean, ended = false) => ({
  currentTime,
  paused,
  ended,
});

describe("captureSourceResume", () => {
  it("does not capture on the first real source (initial autoplay untouched)", () => {
    const empty = hlsOnly("");
    const initial = hlsOnly("https://media.test/master.m3u8");
    const result = captureSourceResume({
      previous: empty,
      current: initial,
      video: media(0, true),
      pending: null,
    });
    expect(result.pending).toBeNull();
    expect(result.previous).toEqual(initial);
  });

  it("captures pause intent and position on a quality swap", () => {
    const first = hlsOnly("https://media.test/master.m3u8?height=720");
    const second = hlsOnly("https://media.test/master.m3u8?height=1080");
    const result = captureSourceResume({
      previous: first,
      current: second,
      video: media(42.5, true),
      pending: null,
    });
    expect(result.pending).toEqual({
      source: second,
      at: 42.5,
      playing: false,
    });
  });

  it("captures play intent on a quality swap", () => {
    const first = dashSource("https://media.test/manifest.mpd?height=720");
    const second = dashSource("https://media.test/manifest.mpd?height=best");
    const result = captureSourceResume({
      previous: first,
      current: second,
      video: media(12, false),
      pending: null,
    });
    expect(result.pending).toEqual({ source: second, at: 12, playing: true });
  });

  it("does not record an untouched initial paused-at-zero element as user intent", () => {
    const first = dashSource("https://media.test/manifest.mpd");
    const second = hlsOnly("https://media.test/master.m3u8");
    const result = captureSourceResume({
      previous: first,
      current: second,
      video: { ...media(0, true), started: false, intentPlaying: null },
      pending: null,
    });
    expect(result.pending).toBeNull();
  });

  it("captures a real pause at 0 after playback started, without a bogus seek", () => {
    const first = hlsOnly("https://media.test/a.m3u8");
    const second = hlsOnly("https://media.test/b.m3u8");
    const result = captureSourceResume({
      previous: first,
      current: second,
      video: { ...media(0, true), started: true, intentPlaying: false },
      pending: null,
    });
    expect(result.pending).toEqual({
      source: second,
      at: null,
      playing: false,
    });
  });

  it("does not replay an ended source even when play intent is still latched", () => {
    const first = hlsOnly("https://media.test/a.m3u8");
    const second = hlsOnly("https://media.test/b.m3u8");
    const result = captureSourceResume({
      previous: first,
      current: second,
      video: { ...media(120, true, true), started: true, intentPlaying: true },
      pending: null,
    });
    expect(result.pending?.playing).toBe(false);
  });

  it("preserves a manual play intent made before playback started", () => {
    const first = dashSource("https://media.test/manifest.mpd");
    const second = hlsOnly("https://media.test/master.m3u8");
    const result = captureSourceResume({
      previous: first,
      current: second,
      video: { ...media(0, true), started: false, intentPlaying: true },
      pending: null,
    });
    expect(result.pending).toEqual({
      source: second,
      at: null,
      playing: true,
    });
  });

  it("preserves an explicit pause before playback started", () => {
    const first = hlsOnly("https://media.test/a.m3u8");
    const second = hlsOnly("https://media.test/b.m3u8");
    const result = captureSourceResume({
      previous: first,
      current: second,
      video: { ...media(0, true), started: false, intentPlaying: false },
      pending: null,
    });
    expect(result.pending).toEqual({
      source: second,
      at: null,
      playing: false,
    });
  });

  it("keeps a pre-captured fallback intent for its target source", () => {
    const dash = dashSource("https://media.test/manifest.mpd");
    const hls = hlsOnly("https://media.test/master.m3u8");
    const preCaptured: SourceResumeIntent = {
      source: hls,
      at: null,
      playing: true,
    };
    const result = captureSourceResume({
      previous: dash,
      current: hls,
      video: { ...media(0, true), started: false, intentPlaying: null },
      pending: preCaptured,
    });
    expect(result.pending).toBe(preCaptured);
  });

  it("keeps the intent latched for the same source across renders", () => {
    const first = hlsOnly("https://media.test/a.m3u8");
    const second = hlsOnly("https://media.test/b.m3u8");
    const captured: SourceResumeIntent = {
      source: second,
      at: 9,
      playing: false,
    };
    const result = captureSourceResume({
      previous: second,
      current: second,
      video: media(9.2, true),
      pending: captured,
    });
    expect(result.pending).toBe(captured);
    expect(resumeIntentForSource(result.pending, second)).toBe(captured);
    expect(resumeIntentForSource(result.pending, first)).toBeNull();
  });

  it("replaces stale intent on a later source swap", () => {
    const second = hlsOnly("https://media.test/b.m3u8");
    const third = hlsOnly("https://media.test/c.m3u8");
    const result = captureSourceResume({
      previous: second,
      current: third,
      video: media(30, false),
      pending: { source: second, at: 9, playing: false },
    });
    expect(result.pending).toEqual({ source: third, at: 30, playing: true });
  });
});
