import { describe, expect, it } from "vitest";
import { addRange, PlaySessionMeter } from "@/lib/play-session-meter";

const tick = (
  m: PlaySessionMeter,
  n: number,
  playing = true,
  visible = true,
) => {
  for (let i = 0; i < n; i++) {
    m.tick({
      dt: 1,
      playing,
      visible,
      muted: false,
      captions: false,
      fullscreen: false,
      pip: false,
      mini: false,
    });
  }
};

describe("addRange", () => {
  it("merges overlapping and touching ranges and keeps them sorted", () => {
    let r: Array<[number, number]> = [];
    r = addRange(r, 10, 20);
    r = addRange(r, 40, 50);
    r = addRange(r, 20.2, 30);
    r = addRange(r, 0, 5);
    expect(r).toEqual([
      [0, 5],
      [10, 30],
      [40, 50],
    ]);
    expect(addRange(r, 4, 45)).toEqual([[0, 50]]);
  });
});

describe("PlaySessionMeter", () => {
  it("counts played media time, not seeks, and the share of the video covered", () => {
    const m = new PlaySessionMeter(100);
    m.start(0);
    for (let t = 1; t <= 20; t++) m.position(t, 1, 1);
    m.seek(20, 70);
    m.position(70, 1, 0.1);
    for (let t = 71; t <= 80; t++) m.position(t, 1, 1);
    const s = m.snapshot();
    expect(s.watchedSeconds).toBe(30);
    expect(s.coverageRatio).toBe(0.3);
    expect(s.segments).toEqual([
      [0, 20],
      [70, 80],
    ]);
    expect(s.seekCount).toBe(1);
    expect(s.seekForwardSeconds).toBe(50);
    expect(s.maxPositionSeconds).toBe(80);
    expect(s.completed).toBe(false);
  });

  it("does not count a jump without a seek event as watching", () => {
    const m = new PlaySessionMeter(600);
    m.start(0);
    m.position(1, 1, 1);
    m.position(300, 1, 1);
    expect(m.snapshot().watchedSeconds).toBe(1);
  });

  it("allows faster playback at higher speeds", () => {
    const m = new PlaySessionMeter(600);
    m.start(0);
    m.position(2, 2, 1);
    m.position(4, 2, 1);
    expect(m.snapshot().watchedSeconds).toBe(4);
  });

  it("completes at 97% or on ended", () => {
    const m = new PlaySessionMeter(100);
    m.start(90);
    for (let t = 91; t <= 97; t++) m.position(t, 1, 1);
    expect(m.snapshot().completed).toBe(true);
    const e = new PlaySessionMeter(0);
    e.start(0);
    e.ended();
    expect(e.snapshot()).toMatchObject({ completed: true, reachedEnd: true });
  });

  it("splits wall time into visible, background and paused", () => {
    const m = new PlaySessionMeter(100);
    tick(m, 3); // before the first frame: nothing
    m.start(0);
    tick(m, 5);
    tick(m, 4, true, false);
    m.pause();
    tick(m, 6, false);
    const s = m.snapshot();
    expect(s.playWallSeconds).toBe(9);
    expect(s.visiblePlaySeconds).toBe(5);
    expect(s.backgroundPlaySeconds).toBe(4);
    expect(s.pausedSeconds).toBe(6);
    expect(s.pauseCount).toBe(1);
  });

  it("measures buffering, speed changes, volume and quality", () => {
    const m = new PlaySessionMeter(100);
    m.start(0);
    m.bufferStart(1000);
    m.bufferStart(1500);
    m.bufferEnd(3500);
    m.rateChange(1.5);
    m.rateChange(2);
    m.volume(0.4);
    m.videoHeight(720);
    m.videoHeight(1080);
    m.videoHeight(480);
    expect(m.snapshot()).toMatchObject({
      bufferCount: 1,
      bufferSeconds: 2.5,
      rateChangeCount: 2,
      maxPlaybackRate: 2,
      volume: 0.4,
      maxVideoHeight: 1080,
    });
  });
});
