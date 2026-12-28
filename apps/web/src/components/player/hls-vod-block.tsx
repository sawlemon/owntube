"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNativeAdapter } from "@/components/player/player-adapters";
import { usePlayerCaptions } from "@/components/player/player-captions";
import { PlayerChrome } from "@/components/player/player-chrome";
import {
  useMiniPlayerMediaBootstrap,
  useReportVideoIntrinsics,
  useShortsNativeAutoplay,
} from "@/components/player/player-media-hooks";
import type { CaptionTrack } from "@/components/player/player-payload";
import {
  type AudioModel,
  dashQualityModel,
  hlsQualityModel,
  nativeQualityModel,
  type QualityModel,
} from "@/components/player/player-quality";
import {
  useLoopMode,
  useSleepTimer,
} from "@/components/player/player-settings-store";
import { readEngineStats } from "@/components/player/player-stats";
import type { SponsorBlockChromeProps } from "@/components/player/player-types";
import { useBackgroundPlayback } from "@/hooks/use-background-playback";
import {
  supportedDashVideoFamilies,
  useDashPlayback,
} from "@/hooks/use-dash-playback";
import { useHlsVodPlayback } from "@/hooks/use-hls-vod-playback";
import type { ScrubPreviewConfig } from "@/hooks/use-scrub-frame-preview";
import { dashCodecTargetHeight } from "@/lib/default-playback-quality";
import { isIosLikeBrowser } from "@/lib/ios-playback";
import { prefersNativeHls } from "@/lib/native-hls";
import {
  type HlsMasterVariant,
  nativeLoopEnabled,
  nativeQualityFromLock,
  nativeQualityOptions,
  nativeQualityParams,
  parseHlsMasterVariants,
  stripQualityParams,
} from "@/lib/player-settings";
import { qualityLabel } from "@/lib/quality-label";
import {
  playbackQualityParams,
  type QualityLock,
  qualityLockTarget,
  withQueryParams,
} from "@/lib/quality-lock";
import {
  getShortsMuted,
  useShortsAudioPersist,
  useShortsUnmuteAfterPlay,
} from "@/lib/shorts-audio-pref";
import {
  captureSourceResume,
  resumeIntentForSource,
} from "@/lib/source-swap-resume";
import { cn } from "@/lib/utils";
import type { VideoChapter } from "@/lib/video-chapters";
import type { VideoHeatmap } from "@/server/catalog/types";

/**
 * Plays the gateway's signed VOD manifests on a plain `<video>`: DASH on
 * dash.js where MSE does better, else HLS — native on Safari/iOS
 * (hardware-decoded, reliable seeking), hls.js everywhere else. Every segment
 * is the gateway's (same origin), so no googlevideo URL reaches the browser.
 *
 * Modeled on `NativeMuxedBlock`; the source is attached by the hook (never via
 * a `src` attribute), and `useNativeAdapter` drives OwnTube's `PlayerChrome`.
 * OwnTube's chrome is used on every platform (including iOS) so SponsorBlock
 * segments/skipping and the rest of the custom UI are always available — the
 * same as the mini player and the muxed/split blocks.
 */
export function HlsVodBlock({
  src,
  poster,
  title,
  reactKey,
  captions,
  volume,
  setVolume,
  settingsOpen,
  onSettingsOpenChange,
  chapters,
  heatmap,
  videoId,
  sponsorSegments,
  sponsorBlockPrefs,
  startAtSeconds,
  cinemaMode,
  onExitCinema,
  onToggleCinema,
  onPlaybackError,
  onEnded,
  nextUp,
  queue,
  autoplayNext,
  onToggleAutoplayNext,
  onPlayNext,
  scrubPreview,
  miniMode = false,
  shortsMode = false,
  shortsActive = true,
  miniStartPaused = false,
  autoplay = false,
  restoredVolume,
  restoredMuted,
  onVideoIntrinsics,
  defaultQualityHeightCap = 1080,
  /** Persistent account quality lock: baseline only for the in-player picker. */
  qualityLock = "off",
  fullscreenAutoBestQuality = false,
  dvr = false,
  dash,
}: SponsorBlockChromeProps & {
  /** The signed HLS master playlist. */
  src: string;
  /** The signed DASH manifest, played where MSE does better; null for DVR. */
  dash: string | null;
  poster?: string;
  title: string;
  reactKey: string;
  captions?: CaptionTrack[];
  volume: number;
  setVolume: (v: number) => void;
  settingsOpen: boolean;
  onSettingsOpenChange: (open: boolean) => void;
  chapters: VideoChapter[];
  /** YouTube's "Most replayed" graph, drawn over the seek bar. */
  heatmap?: VideoHeatmap;
  startAtSeconds?: number;
  cinemaMode: boolean;
  onExitCinema: () => void;
  onToggleCinema: () => void;
  onPlaybackError?: () => void;
  onEnded?: () => void;
  nextUp?: { href: string; title: string } | null;
  queue?: { href: string; title: string }[];
  autoplayNext: boolean;
  onToggleAutoplayNext: () => void;
  onPlayNext: () => void;
  scrubPreview?: ScrubPreviewConfig | null;
  miniMode?: boolean;
  shortsMode?: boolean;
  shortsActive?: boolean;
  miniStartPaused?: boolean;
  autoplay?: boolean;
  restoredVolume?: number;
  restoredMuted?: boolean;
  onVideoIntrinsics?: (width: number, height: number) => void;
  /** DASH ABR ceiling (both windowed and fullscreen) — null means uncapped. */
  defaultQualityHeightCap?: number | null;
  /** Persistent account quality lock; the in-player picker only starts from it. */
  qualityLock?: QualityLock;
  /** Jump to the best DASH quality on entering fullscreen, restore on exit. */
  fullscreenAutoBestQuality?: boolean;
  /** Post-live DVR: plays as HLS everywhere. */
  dvr?: boolean;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** Last start time seeked to. Lets a `?t=` change (chapter click — a soft nav
   *  that does not remount the element) re-seek; normal playback does not. */
  const lastAppliedStartRef = useRef<number | undefined>(undefined);
  const miniShouldAutoplay = miniMode && !miniStartPaused;
  const emitPlaybackError = useCallback(() => {
    if (!onPlaybackError) return;
    window.setTimeout(() => onPlaybackError(), 0);
  }, [onPlaybackError]);

  /**
   * Plain `<video>` URL playback with no level API (iPhone/iPad native HLS, or
   * a browser where hls.js cannot run). Probing up front keeps the first
   * manifest URL consistent with the session picker; the HLS hook confirms it
   * after mount.
   */
  const [noLevelHls, setNoLevelHls] = useState(() => {
    if (typeof window === "undefined") return false;
    const probe = document.createElement("video");
    return prefersNativeHls({
      canPlayNativeHls:
        probe.canPlayType("application/vnd.apple.mpegurl") !== "" ||
        probe.canPlayType("application/x-mpegURL") !== "",
      hasRealMediaSource: "MediaSource" in window,
      iosLike: isIosLikeBrowser(),
    });
  });
  const [masterVariants, setMasterVariants] = useState<HlsMasterVariant[]>([]);
  const [playingVariant, setPlayingVariant] = useState<HlsMasterVariant | null>(
    null,
  );
  const [sessionQualityOverride, setSessionQualityOverride] = useState<
    string | null
  >(null);
  // A new video (or a new account lock) starts from the baseline again; an
  // in-player pick lives only for this video and never writes settings/storage.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on a new video or account baseline.
  useEffect(() => {
    setSessionQualityOverride(null);
  }, [reactKey, qualityLock]);

  // The unfiltered signed master lists every variant this video offers (the
  // playback URL itself may be filtered by `height`/`maxHeight`). Public media
  // route, no auth or cookies needed.
  useEffect(() => {
    if (!noLevelHls || !src) return;
    const controller = new AbortController();
    setMasterVariants([]);
    void fetch(stripQualityParams(src), {
      credentials: "omit",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.text() : ""))
      .then((text) => {
        if (!controller.signal.aborted) {
          setMasterVariants(parseHlsMasterVariants(text));
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [noLevelHls, src]);

  // Intrinsic decoded size: the real resolution playing now, used to label the
  // root Quality row and to degrade gracefully when the master can't be read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the <video> is keyed by reactKey.
  useEffect(() => {
    const v = videoRef.current;
    setPlayingVariant(null);
    if (!v) return;
    const report = () => {
      if (v.videoWidth > 0 && v.videoHeight > 0) {
        setPlayingVariant({ width: v.videoWidth, height: v.videoHeight });
      }
    };
    v.addEventListener("loadedmetadata", report);
    v.addEventListener("resize", report);
    report();
    return () => {
      v.removeEventListener("loadedmetadata", report);
      v.removeEventListener("resize", report);
    };
  }, [videoRef, reactKey]);

  const nativeOptions = useMemo(
    () => nativeQualityOptions(masterVariants, playingVariant),
    [masterVariants, playingVariant],
  );
  const sessionQuality =
    sessionQualityOverride ?? nativeQualityFromLock(qualityLock, nativeOptions);
  const pickSessionQuality = useCallback((value: string) => {
    setSessionQualityOverride(value);
  }, []);
  const nativeModel = useMemo(
    () =>
      nativeQualityModel({
        options: nativeOptions,
        value: sessionQuality,
        playingLabel: playingVariant
          ? qualityLabel(playingVariant.width, playingVariant.height)
          : null,
        onChange: pickSessionQuality,
      }),
    [nativeOptions, sessionQuality, playingVariant, pickSessionQuality],
  );

  // Play the DASH manifest where the browser can MSE-decode a better ladder
  // (VP9/AV1 → >1080p; HLS is AVC-only), else the HLS one. iOS keeps native
  // HLS — MSE strands video there. A dash.js fatal error drops back to HLS for
  // this stream. Decided post-mount (capability probes are browser-only), so
  // both hooks below see an empty src until then and neither double-initializes.
  const [dashDecision, setDashDecision] = useState<{
    key: string;
    src: string | null;
  } | null>(null);
  const [dashFailedKey, setDashFailedKey] = useState<string | null>(null);
  const dashFailed = dashFailedKey === reactKey;
  // Where the video was when DASH failed, and the throughput dash.js had
  // measured: the HLS fallback continues there, at a matching quality,
  // instead of starting the video over at 360p.
  const [fallbackStart, setFallbackStart] = useState<{
    key: string;
    at: number;
    bandwidthBps?: number;
  } | null>(null);
  useEffect(() => {
    if (dashFailed || shortsMode || !dash || dvr || isIosLikeBrowser()) {
      setDashDecision({ key: reactKey, src: null });
      return;
    }
    const families = supportedDashVideoFamilies();
    const locked = qualityLockTarget(qualityLock);
    // Choose the codec for efficient HD first. Best and fullscreen boosts
    // can still use higher rungs when that same codec offers them.
    const target =
      locked === null
        ? String(dashCodecTargetHeight(defaultQualityHeightCap))
        : locked === "best"
          ? "best"
          : String(locked);
    const lockParams =
      qualityLock === "off"
        ? {}
        : playbackQualityParams(qualityLock, defaultQualityHeightCap);
    setDashDecision({
      key: reactKey,
      src: families.length
        ? withQueryParams(
            `${dash}&family=${families.join(",")}&dashTarget=${target}`,
            lockParams,
          )
        : null,
    });
  }, [
    dash,
    reactKey,
    shortsMode,
    dashFailed,
    dvr,
    defaultQualityHeightCap,
    qualityLock,
  ]);
  const decided = dashDecision?.key === reactKey;
  const dashSrc = decided ? dashDecision.src : null;
  // HLS (hls.js or native) reads the same manifest URL. Native/no-level-API
  // playback uses the session-only pick; engines with a level API keep using
  // the persistent account lock as before.
  const effectiveHlsSrc = useMemo(
    () =>
      withQueryParams(
        src,
        noLevelHls
          ? nativeQualityParams(sessionQuality, defaultQualityHeightCap)
          : playbackQualityParams(qualityLock, defaultQualityHeightCap),
      ),
    [src, noLevelHls, sessionQuality, qualityLock, defaultQualityHeightCap],
  );
  // Failures reach `emitPlaybackError` only through the playback hooks, never
  // from the <video>'s own error event: while dash.js owns the element its
  // errors are dash.js's to handle (it resets its MediaSource, then falls back
  // to HLS), and the HLS hook reports a failed source once, after hls.js had
  // its chance to recover. A second reporter reloaded the page under those
  // recoveries, into the same failure, until the recovery budget ran out.

  /**
   * Whether the active short *should* be playing — the source of truth the
   * autoplay drivers read, instead of `shortsActive` alone.
   *
   * `shortsActive` only means "this is the visible short"; treating it as "play
   * this" is what let a paused short resume when the player re-attached (iOS
   * re-fires canplay on foreground, and the fragile per-hook `startedOnce`
   * guards reset). Derive intent from real play/pause transitions instead, held
   * as component state so it survives those re-attaches and every driver agrees.
   *
   * Resets to true per stream, so swiping to a new short still autoplays.
   */
  const [shortsWantsPlay, setShortsWantsPlay] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset per stream
  useEffect(() => {
    setShortsWantsPlay(true);
  }, [reactKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the <video> is keyed by reactKey, so a new stream is a new element to re-attach to.
  useEffect(() => {
    if (!shortsMode) return;
    const el = videoRef.current;
    if (!el) return;
    const onPause = () => setShortsWantsPlay(false);
    const onPlay = () => setShortsWantsPlay(true);
    el.addEventListener("pause", onPause);
    el.addEventListener("play", onPlay);
    return () => {
      el.removeEventListener("pause", onPause);
      el.removeEventListener("play", onPlay);
    };
  }, [videoRef, shortsMode, reactKey]);

  const shortsShouldPlay = shortsMode && shortsActive && shortsWantsPlay;

  const hlsSrc = decided && !dashSrc ? effectiveHlsSrc : "";
  // A quality-lock change swaps the signed manifest (filtered by the gateway).
  // Capture the viewer's exact position and play/pause intent before the new
  // source attaches, so both engines restore it instead of restarting or
  // autoplaying a deliberately paused video.
  const currentSource = { hls: hlsSrc, dash: dashSrc };
  const prevSourceRef = useRef(currentSource);
  const pendingResumeRef =
    useRef<ReturnType<typeof captureSourceResume>["pending"]>(null);
  const captured = captureSourceResume({
    previous: prevSourceRef.current,
    current: currentSource,
    video: videoRef.current,
    pending: pendingResumeRef.current,
  });
  prevSourceRef.current = captured.previous;
  pendingResumeRef.current = captured.pending;
  const pendingResume = resumeIntentForSource(captured.pending, currentSource);
  const resumeAt =
    pendingResume?.at ??
    (fallbackStart?.key === reactKey ? fallbackStart.at : startAtSeconds);
  // undefined on the initial source → hooks use their normal autoplay prop;
  // on a source swap → the captured play/pause intent wins.
  const sourceResumePlaying = pendingResume?.playing;

  const hlsAudio = useHlsVodPlayback(
    videoRef,
    hlsSrc,
    reactKey,
    resumeAt,
    shortsShouldPlay || miniShouldAutoplay || autoplay,
    emitPlaybackError,
    fallbackStart?.key === reactKey ? fallbackStart.bandwidthBps : undefined,
    sourceResumePlaying,
  );

  const dashQuality = useDashPlayback(
    videoRef,
    dashSrc ?? "",
    reactKey,
    pendingResume?.at ?? startAtSeconds,
    shortsShouldPlay || miniShouldAutoplay || autoplay,
    () => {
      const video = videoRef.current;
      const at = video?.currentTime;
      // dash.js reports kbit/s; still registered here, before its teardown.
      const kbps = video ? readEngineStats(video)?.bandwidthKbps : undefined;
      setFallbackStart({
        key: reactKey,
        at:
          typeof at === "number" && Number.isFinite(at) && at > 0
            ? at
            : (startAtSeconds ?? 0),
        bandwidthBps:
          kbps && Number.isFinite(kbps) && kbps > 0 ? kbps * 1000 : undefined,
      });
      setDashFailedKey(reactKey);
    },
    defaultQualityHeightCap,
    fullscreenAutoBestQuality,
    sourceResumePlaying,
  );
  // hls.js reports native playback when it falls back to a plain URL (level API
  // unavailable); follow that for the session picker and manifest params.
  useEffect(() => {
    if (!dashSrc && hlsAudio.native) setNoLevelHls(true);
  }, [dashSrc, hlsAudio.native]);

  // DASH: dash.js's representations (see dashQualityModel). HLS on hls.js:
  // its AVC levels (to 1080p), so a stream that fell back from DASH can still
  // be put back on a higher quality by hand. Native HLS has no level API, so
  // it uses the session-only picker built from the master's actual variants.
  const hlsQuality = hlsAudio.quality;
  const qualityModel: QualityModel = useMemo(() => {
    if (dashSrc) return dashQualityModel(dashQuality);
    if (hlsQuality.items.length >= 2) return hlsQualityModel(hlsQuality);
    return noLevelHls ? nativeModel : { kind: "none" };
  }, [dashSrc, dashQuality, hlsQuality, noLevelHls, nativeModel]);

  // Language picker rows come from whichever engine is active: dash.js's
  // manifest tracks on the DASH upgrade path, hls.js/native renditions
  // otherwise. Single-language videos leave `items` empty → no menu entry.
  const activeAudio = dashSrc ? dashQuality.audio : hlsAudio;
  const audioModel: AudioModel =
    activeAudio.items.length > 1
      ? {
          kind: "tracks",
          index: activeAudio.index,
          setIndex: activeAudio.setIndex,
          items: activeAudio.items,
        }
      : { kind: "none" };

  const adapter = useNativeAdapter({
    mediaKey: reactKey,
    videoRef,
    audioRef,
    externalVolume: volume,
    setExternalVolume: setVolume,
    // Seed the mute from the shared shorts pref (muted until the viewer unmutes
    // one, then it stays on across shorts).
    initialMuted: shortsMode ? getShortsMuted() : undefined,
    followElementMute: shortsMode,
    // Native HLS holds a plain URL, so this element goes to an AirPlay
    // receiver itself (an iPad AirPlays the element that is playing); there
    // is no separate cast element then (see `castsItself` below).
    castSelf: hlsAudio.native && !dashSrc,
  });
  useShortsAudioPersist(adapter.muted, shortsMode);
  useShortsUnmuteAfterPlay(videoRef, shortsMode, reactKey);

  // Sidecar caption <track>s join the element only once its source has loaded
  // metadata. iOS's native HLS player rejects the manifest outright
  // (MEDIA_ERR_SRC_NOT_SUPPORTED, no segment ever fetched) when the <video>
  // already holds <track> children as it starts loading — reproduced on an
  // iPhone with the production manifest: with the tracks 3/3 failures, without
  // or added after loadedmetadata every run played. The manifest carries the
  // same captions in-band meanwhile. Keyed on the active source so a swap hides
  // them again in the same commit, before the new source is attached.
  const activeSource = `${reactKey}|${dashSrc ?? hlsSrc}`;
  const [captionsReadyFor, setCaptionsReadyFor] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the <video> is keyed by reactKey, so a new stream is a new element to listen on.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const ready = () => setCaptionsReadyFor(activeSource);
    if (el.readyState >= HTMLMediaElement.HAVE_METADATA && el.currentSrc) {
      ready();
      return;
    }
    el.addEventListener("loadedmetadata", ready);
    return () => el.removeEventListener("loadedmetadata", ready);
  }, [videoRef, activeSource]);
  const sidecarCaptions = useMemo(
    () => (captionsReadyFor === activeSource ? (captions ?? []) : []),
    [captionsReadyFor, activeSource, captions],
  );

  const captionModel = usePlayerCaptions(
    videoRef,
    sidecarCaptions,
    reactKey,
    true,
  );
  const loopOn = useLoopMode((s) => s.on);
  const sleepTimerKind = useSleepTimer((s) => s.timer.kind);

  useReportVideoIntrinsics(videoRef, onVideoIntrinsics);

  // Shorts autoplay: the browser blocks unmuted autoplay, so (like the muxed
  // block) keep retrying play on canplay/loadeddata — muted while the shared
  // pref is muted so it can start, unmuted once the viewer has turned sound on.
  useShortsNativeAutoplay(videoRef, shortsShouldPlay, reactKey, shortsMode);

  // Lock-screen / Control Center metadata and transport controls.
  useBackgroundPlayback(videoRef, {
    title,
    poster,
    enabled: !miniMode && !shortsMode,
  });

  // Re-seek whenever the requested start time changes to a NEW value. The
  // initial position is handled by `useHlsVodPlayback` (on loadedmetadata), but
  // a chapter click is a soft nav that changes `startAtSeconds` WITHOUT
  // remounting the element or reloading the source, so nothing else re-seeks.
  // `lastAppliedStartRef` keeps ordinary playback/scrubbing from re-seeking.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (
      typeof startAtSeconds !== "number" ||
      !Number.isFinite(startAtSeconds) ||
      startAtSeconds < 0
    ) {
      return;
    }
    if (lastAppliedStartRef.current === startAtSeconds) return;
    const apply = () => {
      lastAppliedStartRef.current = startAtSeconds;
      adapter.seek(startAtSeconds);
    };
    if (v.readyState >= 1) {
      apply();
    } else {
      v.addEventListener("loadedmetadata", apply, { once: true });
      return () => v.removeEventListener("loadedmetadata", apply);
    }
  }, [adapter, startAtSeconds]);

  useMiniPlayerMediaBootstrap(
    adapter,
    miniMode,
    shortsMode,
    restoredVolume,
    restoredMuted,
  );

  return (
    <div
      ref={shellRef}
      tabIndex={-1}
      className={cn(
        // Transparent in shorts so the slide's thumbnail backdrop shows through
        // while buffering / behind letterboxing; black everywhere else.
        "group/player relative overflow-hidden focus:outline-none",
        shortsMode
          ? "h-full w-full bg-transparent"
          : cinemaMode
            ? "aspect-video w-full max-h-[min(88vh,92dvh)] rounded-lg bg-black shadow-xl ring-1 ring-white/10"
            : "aspect-video w-full bg-black",
      )}
    >
      <video
        key={reactKey}
        ref={videoRef}
        poster={shortsMode ? undefined : poster}
        muted={shortsMode}
        loop={nativeLoopEnabled(loopOn, sleepTimerKind) && !shortsMode}
        playsInline
        x-webkit-airplay="allow"
        preload="auto"
        // Video/segments (dash.js/hls.js fetch these themselves, unaffected
        // by this attribute) and caption <track>s now live on the media
        // origin (see media-origin.ts) — cross-origin <track> loading
        // requires this. No credentials needed (media routes don't check
        // session), so "anonymous" (no cookies) is correct.
        crossOrigin="anonymous"
        onEnded={onEnded}
        className="absolute inset-0 h-full w-full object-contain"
      >
        {sidecarCaptions.map((track) => (
          <track
            key={`${track.languageCode}-${track.label}`}
            kind="subtitles"
            srcLang={track.languageCode}
            label={track.label}
            src={track.src}
          />
        ))}
      </video>
      <PlayerChrome
        adapter={adapter}
        shellRef={shellRef}
        title={title}
        chapters={chapters}
        heatmap={heatmap}
        videoId={videoId}
        sponsorSegments={sponsorSegments}
        sponsorBlockPrefs={sponsorBlockPrefs}
        quality={qualityModel}
        audio={audioModel}
        captions={captionModel}
        settingsOpen={settingsOpen}
        onSettingsOpenChange={onSettingsOpenChange}
        cinemaMode={cinemaMode}
        onExitCinema={onExitCinema}
        onToggleCinema={onToggleCinema}
        scrubPreview={scrubPreview ?? null}
        nextUp={nextUp}
        queue={queue}
        autoplayNext={autoplayNext}
        onToggleAutoplayNext={onToggleAutoplayNext}
        onPlayNext={onPlayNext}
        miniMode={miniMode}
        shortsMode={shortsMode}
        miniStartPaused={miniStartPaused}
        castsItself={hlsAudio.native && !dashSrc}
        castSrc={src}
      />
    </div>
  );
}
