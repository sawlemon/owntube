"use client";

import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { PlayerAdapter } from "@/components/player/player-types";
import { readPlayerMediaPrefs } from "@/lib/player-media-prefs";

export function useReportVideoIntrinsics(
  videoRef: RefObject<HTMLVideoElement | null>,
  onVideoIntrinsics?: (width: number, height: number) => void,
) {
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !onVideoIntrinsics) return;
    const report = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        onVideoIntrinsics(video.videoWidth, video.videoHeight);
      }
    };
    video.addEventListener("loadedmetadata", report);
    report();
    return () => video.removeEventListener("loadedmetadata", report);
  }, [videoRef, onVideoIntrinsics]);
}

/** Once when mini player is ready: volume + mute from user prefs (via adapter, not video.muted). */
export function useMiniPlayerMediaBootstrap(
  adapter: PlayerAdapter,
  miniMode: boolean,
  shortsMode: boolean,
  restoredVolume?: number,
  restoredMuted?: boolean,
) {
  const appliedRef = useRef(false);
  useEffect(() => {
    if (!miniMode || shortsMode) return;
    if (!adapter.canPlay || appliedRef.current) return;
    appliedRef.current = true;
    const prefs = readPlayerMediaPrefs();
    const vol =
      typeof restoredVolume === "number" && Number.isFinite(restoredVolume)
        ? restoredVolume
        : prefs.volume;
    adapter.setVolume(vol);
    // A full→mini transition must never silence audio — only lift a mute if the
    // restored/pref state is explicitly unmuted. (Never force-mute the mini.)
    const muted =
      typeof restoredMuted === "boolean" ? restoredMuted : prefs.muted;
    if (adapter.muted && !muted) adapter.toggleMuted();
  }, [
    adapter,
    adapter.canPlay,
    miniMode,
    restoredVolume,
    restoredMuted,
    shortsMode,
  ]);
}

/**
 * Watch-page autoplay when the browser refuses sound. dash.js / hls.js ask for
 * an unmuted play() once the stream is ready; a page opened without a click on
 * it (new tab, reload, bookmark, link from elsewhere) — and Safari's stricter
 * per-site policy even after one — rejects that, and the video sat paused on
 * its poster. Like YouTube: retry once, then start muted and say so (the
 * caller shows an Unmute button while `mutedByPolicy`). The forced mute isn't
 * saved as the volume preference (only volume persists).
 */
export function useAutoplayMutedFallback(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  enabled: boolean,
  streamKey: string,
): { mutedByPolicy: boolean; unmute: () => void } {
  const [mutedByPolicy, setMutedByPolicy] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: streamKey is a new <video> (keyed), so the fallback re-arms for it.
  useEffect(() => {
    setMutedByPolicy(false);
    if (!enabled) return;
    const el = videoRef.current;
    if (!el) return;
    let done = false;
    let timer = 0;
    const finish = () => {
      done = true;
      window.clearTimeout(timer);
    };
    const attempt = () => {
      if (done || !el.paused || el.ended) return;
      done = true;
      void el.play().catch((err: unknown) => {
        if ((err as DOMException)?.name !== "NotAllowedError") return;
        el.muted = true;
        void el
          .play()
          .then(() => setMutedByPolicy(true))
          .catch(() => {
            /* even muted refused (e.g. Low Power Mode): poster + play button */
          });
      });
    };
    // Give the engine's own autoplay a moment first; step in only if the
    // element is ready and still hasn't started.
    const onReady = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(attempt, 600);
    };
    el.addEventListener("playing", finish);
    el.addEventListener("canplay", onReady);
    if (el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) onReady();
    return () => {
      finish();
      el.removeEventListener("playing", finish);
      el.removeEventListener("canplay", onReady);
    };
  }, [enabled, streamKey, videoRef]);

  // Any unmute (the button, the player's own control, the M key) ends it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-attach to the keyed <video> of each stream.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !mutedByPolicy) return;
    const onVolume = () => {
      if (!el.muted) setMutedByPolicy(false);
    };
    el.addEventListener("volumechange", onVolume);
    return () => el.removeEventListener("volumechange", onVolume);
  }, [mutedByPolicy, streamKey, videoRef]);

  const unmute = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = false;
    setMutedByPolicy(false);
  }, [videoRef]);

  return { mutedByPolicy, unmute };
}

/** Autoplay for Shorts / mini on native <video> (muxed + split). */
export function useShortsNativeAutoplay(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  enabled: boolean,
  streamKey: string,
  muteForAutoplayPolicy = false,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: streamKey retriggers autoplay for a remounted native media source.
  useEffect(() => {
    if (!enabled) return;
    const el = videoRef.current;
    if (!el) return;

    let startedOnce = false;

    const tryPlay = () => {
      if (startedOnce || !el.paused || el.ended) return;
      if (muteForAutoplayPolicy) el.muted = true;
      void el.play().catch(() => {
        /* autoplay policy — retried by the poll/events below */
      });
    };

    // A single ready event or the play attempt itself may miss (the generated
    // HLS is still building its manifest on first mount), so poll as a reliable
    // backstop until the first `playing`.
    const poll = window.setInterval(tryPlay, 300);

    // Stop retrying once it's genuinely playing so we never fight a manual pause.
    const onPlaying = () => {
      startedOnce = true;
      window.clearInterval(poll);
    };
    el.addEventListener("playing", onPlaying);

    const readyEvents = [
      "loadedmetadata",
      "loadeddata",
      "canplay",
      "canplaythrough",
    ] as const;
    for (const e of readyEvents) el.addEventListener(e, tryPlay);

    tryPlay();
    const stopPoll = window.setTimeout(
      () => window.clearInterval(poll),
      10_000,
    );

    return () => {
      startedOnce = true;
      window.clearInterval(poll);
      window.clearTimeout(stopPoll);
      el.removeEventListener("playing", onPlaying);
      for (const e of readyEvents) el.removeEventListener(e, tryPlay);
    };
  }, [enabled, muteForAutoplayPolicy, streamKey, videoRef]);
}
