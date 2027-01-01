import { describe, expect, it } from "vitest";
import {
  AUTOPLAY_MUTED_EVENT,
  autoplaySoundOn,
  autoplayWithMutedFallback,
  clearAutoplayMuted,
  isAutoplayMuted,
  retryAutoplayMuted,
} from "@/lib/autoplay-muted";

/** A media element whose play() is refused while `refuse(muted)` says so. */
function fakeMedia(refuse: (muted: boolean) => string | null) {
  const events: string[] = [];
  const el = {
    muted: false,
    volume: 1,
    plays: 0,
    play() {
      el.plays += 1;
      const name = refuse(el.muted);
      return name
        ? Promise.reject(Object.assign(new Error(name), { name }))
        : Promise.resolve();
    },
    dispatchEvent(e: Event) {
      events.push(e.type);
      return true;
    },
  };
  return { el, events, media: el as unknown as HTMLMediaElement };
}

describe("autoplaySoundOn (ordinary Watch)", () => {
  it("plays unmuted at the saved level when the browser allows it", async () => {
    const { el, events, media } = fakeMedia(() => null);
    el.volume = 0.48;
    await autoplaySoundOn(media);
    expect(el.muted).toBe(false);
    expect(el.volume).toBe(0.48);
    expect(el.plays).toBe(1);
    expect(events).toEqual([]);
    expect(isAutoplayMuted(media)).toBe(false);
  });

  it("policy refusal: one attempt, no muted retry, stays paused/unmuted", async () => {
    const { el, events, media } = fakeMedia((muted) =>
      muted ? null : "NotAllowedError",
    );
    el.volume = 0.48;
    await autoplaySoundOn(media);
    expect(el.plays).toBe(1);
    expect(el.muted).toBe(false);
    expect(el.volume).toBe(0.48);
    expect(events).toEqual([]);
    expect(isAutoplayMuted(media)).toBe(false);
  });

  it("the press after a refusal plays with sound (gesture now allowed)", async () => {
    let refuse = (muted: boolean) => (muted ? null : "NotAllowedError");
    const { el, media } = fakeMedia((m) => refuse(m));
    el.volume = 0.48;
    await autoplaySoundOn(media);
    expect(el.muted).toBe(false);
    // The click itself is the gesture: the browser now allows unmuted play.
    refuse = () => null;
    await media.play();
    expect(el.muted).toBe(false);
    expect(el.volume).toBe(0.48);
    expect(el.plays).toBe(2);
  });

  it("preserves an intentional mute: no audible playback, flag kept", async () => {
    const { el, media } = fakeMedia(() => null);
    el.muted = true;
    el.volume = 0.48;
    await autoplaySoundOn(media);
    expect(el.muted).toBe(true);
    expect(el.volume).toBe(0.48);
    expect(el.plays).toBe(1);
  });

  it("preserves zero volume: no audible playback, gain kept", async () => {
    const { el, media } = fakeMedia(() => null);
    el.volume = 0;
    await autoplaySoundOn(media);
    expect(el.muted).toBe(false);
    expect(el.volume).toBe(0);
    expect(el.plays).toBe(1);
  });

  it("other failures are left paused without muting", async () => {
    const { el, events, media } = fakeMedia(() => "AbortError");
    await autoplaySoundOn(media);
    expect(el.muted).toBe(false);
    expect(el.plays).toBe(1);
    expect(events).toEqual([]);
  });
});

describe("autoplayWithMutedFallback", () => {
  it("plays unmuted when the browser allows it", async () => {
    const { el, events, media } = fakeMedia(() => null);
    await autoplayWithMutedFallback(media);
    expect(el.muted).toBe(false);
    expect(el.plays).toBe(1);
    expect(events).toEqual([]);
  });

  it("starts muted and says so when unmuted autoplay is refused", async () => {
    const { el, events, media } = fakeMedia((muted) =>
      muted ? null : "NotAllowedError",
    );
    await autoplayWithMutedFallback(media);
    expect(el.muted).toBe(true);
    expect(el.plays).toBe(2);
    expect(events).toEqual([AUTOPLAY_MUTED_EVENT]);
  });

  it("leaves the element unmuted when muted playback is refused too", async () => {
    const { el, events, media } = fakeMedia(() => "NotAllowedError");
    await autoplayWithMutedFallback(media);
    expect(el.muted).toBe(false);
    expect(events).toEqual([]);
  });

  it("doesn't mute for failures other than the autoplay policy", async () => {
    const { el, events, media } = fakeMedia(() => "AbortError");
    await autoplayWithMutedFallback(media);
    expect(el.muted).toBe(false);
    expect(el.plays).toBe(1);
    expect(events).toEqual([]);
  });

  it("leaves an element the viewer muted alone", async () => {
    const { el, events, media } = fakeMedia(() => "NotAllowedError");
    el.muted = true;
    await autoplayWithMutedFallback(media);
    expect(el.muted).toBe(true);
    expect(el.plays).toBe(1);
    expect(events).toEqual([]);
  });

  it("does not announce the fallback when the element went audible while play() was pending", async () => {
    const { el, events, media } = fakeMedia(() => null);
    let resolvePlay: (() => void) | null = null;
    const settlePlay = () => {
      resolvePlay?.();
    };
    el.play = () =>
      new Promise<void>((resolve) => {
        resolvePlay = resolve;
      });
    const pending = retryAutoplayMuted(media);
    expect(el.muted).toBe(true);
    // Unmuted behind the retry's back while its play() is still pending.
    el.muted = false;
    settlePlay();
    await pending;
    expect(el.muted).toBe(false);
    expect(events).toEqual([]);
    expect(isAutoplayMuted(media)).toBe(false);
  });

  it("does not undo an explicit user mute when its own play() rejects late", async () => {
    const { el, events, media } = fakeMedia(() => null);
    let rejectPlay: ((err: Error) => void) | null = null;
    const failPlay = (err: Error) => rejectPlay?.(err);
    el.play = () =>
      new Promise<void>((_resolve, reject) => {
        rejectPlay = reject;
      });
    const pending = retryAutoplayMuted(media);
    expect(el.muted).toBe(true);
    // The viewer takes over (explicit mute) while play() is pending: the
    // fallback marker is cleared, so the late rejection must leave their
    // mute alone instead of forcing `muted = false`.
    clearAutoplayMuted(media);
    failPlay(Object.assign(new Error("nope"), { name: "NotAllowedError" }));
    await pending;
    expect(el.muted).toBe(true);
    expect(events).toEqual([]);
    expect(isAutoplayMuted(media)).toBe(false);
  });

  it("clears its bookkeeping when its own play() fails (element left unmuted for the next retry)", async () => {
    const { el, events, media } = fakeMedia(() => null);
    let rejectPlay: ((err: Error) => void) | null = null;
    const failPlay = (err: Error) => rejectPlay?.(err);
    el.play = () =>
      new Promise<void>((_resolve, reject) => {
        rejectPlay = reject;
      });
    const pending = retryAutoplayMuted(media);
    expect(el.muted).toBe(true);
    expect(isAutoplayMuted(media)).toBe(true);
    failPlay(Object.assign(new Error("nope"), { name: "NotAllowedError" }));
    await pending;
    // The documented contract: leaves the element unmuted again when even
    // muted playback is refused, and clears the fallback bookkeeping so a
    // later retry can take ownership again.
    expect(el.muted).toBe(false);
    expect(events).toEqual([]);
    expect(isAutoplayMuted(media)).toBe(false);
  });
});
