"use client";

import { useEffect, useRef } from "react";
import { PlaySessionMeter } from "@/lib/play-session-meter";
import { takePlaySource } from "@/lib/play-source";
import { trpc } from "@/trpc/react";

type PlaySessionRecorderProps = {
  videoId: string;
  channelId?: string;
  videoTitle?: string;
  channelName?: string;
  durationSeconds?: number;
  isLive?: boolean;
  isShort?: boolean;
  /** The persistent player is showing as the mini player. */
  mini?: boolean;
};

/** How often a running sitting is reported (also on pause, hide and leave). */
const REPORT_EVERY_MS = 15_000;
/** Resuming after this long idle is a new sitting (as SITTING_GAP_MS in favourites.ts). */
const SITTING_IDLE_MS = 30 * 60 * 1000;

function newSessionKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function deviceInfo() {
  const ua = navigator.userAgent;
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const os = /iPhone|iPod/.test(ua)
    ? "ios"
    : /iPad/.test(ua) || touchMac
      ? "ipados"
      : /Android/.test(ua)
        ? "android"
        : /CrOS/.test(ua)
          ? "chromeos"
          : /Mac OS X|Macintosh/.test(ua)
            ? "macos"
            : /Windows/.test(ua)
              ? "windows"
              : /Linux/.test(ua)
                ? "linux"
                : "other";
  const shortSide = Math.min(window.screen.width, window.screen.height);
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const deviceClass: "phone" | "tablet" | "desktop" =
    os === "ipados"
      ? "tablet"
      : shortSide < 600 && (coarse || os === "ios" || os === "android")
        ? "phone"
        : coarse && shortSide < 1100
          ? "tablet"
          : "desktop";
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return {
    deviceClass,
    os,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    standalone,
  };
}

/**
 * Records each sitting with a video as a play session: when, for how long, how
 * much of it, at what speed, with which interruptions, on which device and
 * from where — for analysing viewing habits and for the favourites lane in
 * Recommended. Mounted beside the persistent player (so the mini player counts
 * too) and on Shorts. Playing a finished video again starts a new sitting.
 */
export function PlaySessionRecorder({
  videoId,
  channelId,
  videoTitle,
  channelName,
  durationSeconds = 0,
  isLive = false,
  isShort = false,
  mini = false,
}: PlaySessionRecorderProps) {
  const { mutate } = trpc.playSessions.record.useMutation();
  const mutateRef = useRef(mutate);
  mutateRef.current = mutate;
  const miniRef = useRef(mini);
  miniRef.current = mini;
  const meta = useRef({ channelId, videoTitle, channelName });
  meta.current = { channelId, videoTitle, channelName };

  useEffect(() => {
    const send = mutateRef.current;
    const isThisPlayer = (
      target: EventTarget | null,
    ): target is HTMLVideoElement => {
      if (!(target instanceof HTMLVideoElement)) return false;
      if (target.hasAttribute("data-ot-cast")) {
        // The hidden cast element carries playback while casting.
        if (target.getAttribute("data-ot-cast") !== "casting") return false;
      }
      const root = target.closest("[data-ot-player-root]");
      return root?.getAttribute("data-ot-player-video-id") === videoId;
    };
    const findVideo = (): HTMLVideoElement | null => {
      const all = document.querySelectorAll<HTMLVideoElement>(
        `[data-ot-player-root][data-ot-player-video-id="${CSS.escape(videoId)}"] video`,
      );
      for (const el of all) {
        if (el.getAttribute("data-ot-cast") === "casting") return el;
      }
      for (const el of all) if (!el.hasAttribute("data-ot-cast")) return el;
      return null;
    };

    let key = newSessionKey();
    let meter = new PlaySessionMeter(isLive ? 0 : durationSeconds);
    let startedAtMs = 0;
    let source = { source: "direct", sourcePath: null as string | null };
    let lastReportJson = "";
    /** Last moment the video was playing, for the idle rule. */
    let lastActiveMs = Date.now();
    let lastTick = performance.now();
    let lastPositionAt = performance.now();
    let seekFrom: number | null = null;
    const tzOffsetMinutes = -new Date().getTimezoneOffset();
    const device = deviceInfo();

    const report = () => {
      if (!meter.hasStarted) return;
      const snap = meter.snapshot();
      const payload = {
        sessionKey: key,
        videoId,
        channelId: meta.current.channelId,
        videoTitle: meta.current.videoTitle,
        channelName: meta.current.channelName,
        isShort,
        isLive,
        startedAtMs,
        endedAtMs: Date.now(),
        tzOffsetMinutes,
        videoDurationSeconds: isLive ? undefined : durationSeconds || undefined,
        ...snap,
        source: source.source,
        sourcePath: source.sourcePath?.slice(0, 500) ?? undefined,
        ...device,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      };
      // Skip a report identical to the last one (paused, nothing changed).
      const { endedAtMs: _t, ...comparable } = payload;
      const json = JSON.stringify(comparable);
      if (json === lastReportJson) return;
      lastReportJson = json;
      send(payload);
    };

    const beginIfNeeded = (el: HTMLVideoElement) => {
      if (meter.hasStarted) return;
      if (!startedAtMs) source = takePlaySource();
      startedAtMs = Date.now();
      meter.start(el.currentTime || 0);
      meter.volume(el.muted ? 0 : el.volume);
      lastPositionAt = performance.now();
    };

    /** Playing again after the end is another sitting with the same video. */
    const restartAfterEnd = (el: HTMLVideoElement) => {
      report();
      key = newSessionKey();
      meter = new PlaySessionMeter(isLive ? 0 : durationSeconds);
      source = {
        source: "replay",
        sourcePath: window.location.pathname + window.location.search,
      };
      startedAtMs = Date.now();
      meter.start(el.currentTime || 0);
      lastReportJson = "";
    };

    /**
     * Playing on starts another sitting when the video was watched through
     * (from anywhere before 90%, or once it really ended: letting the last
     * seconds after 97% run is the same sitting), or after a long idle.
     */
    const startsNewSitting = (el: HTMLVideoElement) => {
      if (!meter.hasStarted) return false;
      if (Date.now() - lastActiveMs > SITTING_IDLE_MS) return true;
      if (!meter.isFinished) return false;
      const duration = el.duration || durationSeconds;
      return meter.reachedEnd || el.currentTime < duration * 0.9;
    };

    const onPlaying = (e: Event) => {
      if (!isThisPlayer(e.target)) return;
      const el = e.target;
      if (startsNewSitting(el)) restartAfterEnd(el);
      else beginIfNeeded(el);
      lastActiveMs = Date.now();
      meter.bufferEnd(Date.now());
      meter.setDuration(el.duration);
    };
    const onTimeUpdate = (e: Event) => {
      if (!isThisPlayer(e.target) || !meter.hasStarted) return;
      const el = e.target;
      if (!el.paused) lastActiveMs = Date.now();
      const now = performance.now();
      meter.position(
        el.currentTime,
        el.playbackRate || 1,
        (now - lastPositionAt) / 1000,
      );
      lastPositionAt = now;
      meter.videoHeight(el.videoHeight);
    };
    const onSeeking = (e: Event) => {
      if (!isThisPlayer(e.target)) return;
      seekFrom ??= meter.snapshot().endPositionSeconds ?? null;
    };
    const onSeeked = (e: Event) => {
      if (!isThisPlayer(e.target)) return;
      const el = e.target;
      // Scrubbing back while it plays on is a replay too (`playing` does not
      // always fire again then).
      if (!el.paused && startsNewSitting(el)) restartAfterEnd(el);
      else if (seekFrom !== null) meter.seek(seekFrom, el.currentTime);
      seekFrom = null;
      lastPositionAt = performance.now();
    };
    const onPause = (e: Event) => {
      if (!isThisPlayer(e.target) || e.target.ended) return;
      meter.pause();
      report();
    };
    const onWaiting = (e: Event) => {
      if (isThisPlayer(e.target)) meter.bufferStart(Date.now());
    };
    const onRate = (e: Event) => {
      if (isThisPlayer(e.target)) meter.rateChange(e.target.playbackRate);
    };
    const onVolume = (e: Event) => {
      if (isThisPlayer(e.target))
        meter.volume(e.target.muted ? 0 : e.target.volume);
    };
    const onEnded = (e: Event) => {
      if (!isThisPlayer(e.target)) return;
      meter.ended();
      report();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") report();
    };
    const onPageHide = () => report();

    const tick = () => {
      const now = performance.now();
      const el = findVideo();
      const playing = Boolean(el && !el.paused && !el.ended);
      const fs = document.fullscreenElement;
      meter.tick({
        dt: (now - lastTick) / 1000,
        playing,
        visible: document.visibilityState === "visible",
        muted: Boolean(el?.muted || el?.volume === 0),
        captions: Boolean(
          el && Array.from(el.textTracks).some((t) => t.mode === "showing"),
        ),
        fullscreen: Boolean(fs && el && (fs === el || fs.contains(el))),
        pip: Boolean(el && document.pictureInPictureElement === el),
        mini: miniRef.current,
      });
      lastTick = now;
    };

    // A player that was already playing when this mounted (mini → watch page).
    const existing = findVideo();
    if (existing && !existing.paused && !existing.ended)
      beginIfNeeded(existing);

    const opts = true;
    document.addEventListener("playing", onPlaying, opts);
    document.addEventListener("timeupdate", onTimeUpdate, opts);
    document.addEventListener("seeking", onSeeking, opts);
    document.addEventListener("seeked", onSeeked, opts);
    document.addEventListener("pause", onPause, opts);
    document.addEventListener("waiting", onWaiting, opts);
    document.addEventListener("ratechange", onRate, opts);
    document.addEventListener("volumechange", onVolume, opts);
    document.addEventListener("ended", onEnded, opts);
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    const ticker = window.setInterval(tick, 1000);
    const reporter = window.setInterval(report, REPORT_EVERY_MS);

    return () => {
      tick();
      report();
      window.clearInterval(ticker);
      window.clearInterval(reporter);
      document.removeEventListener("playing", onPlaying, opts);
      document.removeEventListener("timeupdate", onTimeUpdate, opts);
      document.removeEventListener("seeking", onSeeking, opts);
      document.removeEventListener("seeked", onSeeked, opts);
      document.removeEventListener("pause", onPause, opts);
      document.removeEventListener("waiting", onWaiting, opts);
      document.removeEventListener("ratechange", onRate, opts);
      document.removeEventListener("volumechange", onVolume, opts);
      document.removeEventListener("ended", onEnded, opts);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [videoId, durationSeconds, isLive, isShort]);

  return null;
}
