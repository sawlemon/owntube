"use client";

import type {
  ErrorEvent as DashErrorEvent,
  MediaInfo,
  MediaPlayerClass,
  Representation,
} from "dashjs";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  recordPlayerError,
  registerStatsSource,
} from "@/components/player/player-stats";
import { languageFirstAudioMenuLabel } from "@/lib/audio-track-label";
import { retryAutoplayMuted } from "@/lib/autoplay-muted";
import { dashQualityCapKbps } from "@/lib/dash-quality-cap";
import { isIosLikeBrowser } from "@/lib/ios-playback";
import {
  classifyDashManifestFailure,
  isDashManifestLoadFailure,
  type PlaybackDenial,
} from "@/lib/playback-denial";
import { qualityLabel, tallest } from "@/lib/quality-label";

type IsTypeSupported = { isTypeSupported?(type: string): boolean };

function mseCodecSupported(mimeType: string, codecs: string): boolean {
  const type = `${mimeType}; codecs="${codecs}"`;
  const w = window as unknown as {
    MediaSource?: IsTypeSupported;
    ManagedMediaSource?: IsTypeSupported;
  };
  if (w.MediaSource?.isTypeSupported) {
    return w.MediaSource.isTypeSupported(type);
  }
  if (w.ManagedMediaSource?.isTypeSupported) {
    return w.ManagedMediaSource.isTypeSupported(type);
  }
  return true;
}

/**
 * Seeks execute at a cheap rung (highest ≤ this) so the first frame at the
 * new position needs only a small segment — YouTube's trick for near-instant
 * scrubbing. Once the seek renders, quality jumps straight back to what the
 * measured throughput supports and `fastSwitchEnabled` re-fetches the forward
 * buffer, so the soft frame sharpens within a few seconds.
 *
 * Imperative (setRepresentation…, autoSwitchBitrate off/on) rather than a
 * declarative maxBitrate cap: dash.js satisfies a seek with the *current*
 * representation regardless of a cap set at seek time (a 2–3s multi-MB 4K
 * fetch), and after uncapping, a buffer full of cheap segments keeps its ABR
 * parked low for ~10s despite a huge throughput estimate. Measured: capped
 * seeks 2.2–3.7s; imperative seeks ~540ms at 2160p.
 */
const SEEK_FAST_MAX_KBPS = 2000;
/** Opening ceiling before the portal cap can be computed — see updateSettings. */
const INITIAL_MAX_KBPS = 12000;
/** Headroom factor on measured throughput when jumping back up post-seek. */
const POST_SEEK_THROUGHPUT_SAFETY = 0.7;

const VIDEO_CODEC_RE = /avc1|avc3|av01|vp0?9|vp8|hev1|hvc1|dvh/i;
const MSE_UNDECODABLE_ON_IOS_RE = /av01|vp0?9|vp8/i;

type RepresentationLike = Pick<Representation, "codecs" | "mimeType">;

/**
 * Drop video representations the device can't decode via MSE, so dash.js ABR
 * never strands the video track (frozen video while AAC audio still plays and
 * seeks — the classic iOS symptom).
 *
 * Keyed off `codecs` (not `mimeType`, which dash.js often leaves empty at
 * filter time). Only iOS-family devices get the hard AVC/HEVC clamp — desktop
 * Safari 14.1+ decodes VP9 via MSE just fine, so it (and everything else)
 * gets the honest platform probe, keeping VP9/AV1 where they're decodable.
 */
function videoRepresentationPlayable(rep: RepresentationLike): boolean;
function videoRepresentationPlayable(rep: Representation): boolean;
function videoRepresentationPlayable(rep: RepresentationLike): boolean {
  const codecs = rep?.codecs ?? "";
  if (!codecs || !VIDEO_CODEC_RE.test(codecs)) return true; // audio/unknown: keep
  if (isIosLikeBrowser() && MSE_UNDECODABLE_ON_IOS_RE.test(codecs)) {
    return false;
  }
  // dash.js often leaves mimeType empty at filter time. Guessing a container
  // here is wrong (VP9 probed as video/mp4 fails everywhere, silently dropping
  // the whole video track) — keep the rep and let dash.js's own capability
  // check, which sees the real mimeType, do the filtering.
  if (!rep?.mimeType) return true;
  return mseCodecSupported(rep.mimeType, codecs);
}

/**
 * Attach dash.js to a plain `<video>` element for VOD playback via MSE.
 *
 * YouTube exposes >1080p only as VP9 (WebM) or AV1 video-only streams, which
 * HLS cannot carry (hls.js doesn't demux WebM). The gateway's signed MPD lists
 * the full ladder of one codec family (`&family=`); dash.js plays it as a
 * single MSE pipeline, so scrubbing and quality both work.
 *
 * The MPD and its segments are the gateway's, on this origin, so dash.js
 * never touches googlevideo.
 */
export type DashQualityState = {
  /**
   * Video representations, keyed by dash.js's own representation `id` (a
   * stable string, e.g. the itag) rather than array position — the live
   * array `getRepresentationsByType` returns is dynamically re-filtered by
   * the current `maxBitrate` cap (confirmed empirically: capping shrinks AND
   * re-indexes it), so array positions captured once go stale the moment the
   * cap changes. IDs stay valid regardless.
   */
  items: { id: string; label: string }[];
  /** id of the representation actually rendering (tracked via qualityChangeRendered, not just the last request). */
  activeId: string | null;
  mode: "auto" | "manual";
  /** `null` reverts to capped auto-ABR; an id pins to that representation (above or below the cap) until the next video. */
  setQuality: (id: string | null) => void;
  /**
   * Audio language tracks from the manifest (one AdaptationSet per language —
   * see dash/generate.ts). `items` stays empty for single-language videos, so
   * consumers can use its length to decide whether to render a picker.
   */
  audio: {
    items: { label: string }[];
    index: number;
    setIndex: (i: number) => void;
  };
};

export function useDashPlayback(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  src: string,
  streamKey: string,
  startAtSeconds?: number,
  autoPlay = false,
  onFatalError?: (denial?: PlaybackDenial) => void,
  /** Ceiling for auto-ABR (both windowed and fullscreen) — `null` means uncapped. Defaults to 1080p, matching defaultPlaybackQuality's own default. */
  defaultQualityHeightCap: number | null = 1080,
  /** Jump to the single best representation on entering fullscreen, restoring whatever was active on exit. */
  fullscreenAutoBest = false,
  /**
   * Captured play/pause intent for a quality-lock manifest swap. Undefined on
   * the initial source, when `autoPlay` decides; on a swap, overrides it so a
   * deliberately paused video stays paused at the restored position.
   */
  sourceResumePlaying?: boolean,
  /**
   * Ordinary Watch mode (full player, not Shorts/mini): a policy refusal
   * leaves the video paused at the saved sound instead of starting it
   * muted. Covers sourceResumePlaying=true whenever autoPlay may be false.
   */
  soundOnAutoplay?: boolean,
): DashQualityState {
  const playerRef = useRef<MediaPlayerClass | null>(null);
  // Held in a ref so a new callback identity (parent re-render) does not tear
  // down and rebuild the dash.js instance mid-playback.
  const onFatalErrorRef = useRef(onFatalError);
  onFatalErrorRef.current = onFatalError;
  const startAtRef = useRef(startAtSeconds);
  startAtRef.current = startAtSeconds;
  const autoPlayRef = useRef(autoPlay);
  autoPlayRef.current = autoPlay;
  const sourceResumePlayingRef = useRef(sourceResumePlaying);
  sourceResumePlayingRef.current = sourceResumePlaying;
  const defaultCapRef = useRef(defaultQualityHeightCap);
  defaultCapRef.current = defaultQualityHeightCap;
  const fullscreenAutoBestRef = useRef(fullscreenAutoBest);
  fullscreenAutoBestRef.current = fullscreenAutoBest;

  const [items, setItems] = useState<{ id: string; label: string }[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [mode, setMode] = useState<"auto" | "manual">("auto");
  const [audioItems, setAudioItems] = useState<{ label: string }[]>([]);
  const [audioIndex, setAudioIndex] = useState(0);
  // Imperative escape hatch the effect below wires up once the dash.js
  // instance exists; `setQuality` itself has a stable identity across
  // re-renders so it's safe for consumers to pass directly as a prop/callback.
  const setQualityImplRef = useRef<(id: string | null) => void>(() => {});
  const setQuality = useCallback((id: string | null) => {
    setQualityImplRef.current(id);
  }, []);
  const setAudioImplRef = useRef<(i: number) => void>(() => {});
  const setAudioIndexImperative = useCallback((i: number) => {
    setAudioImplRef.current(i);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: streamKey forces a fresh dash.js instance when the player swaps sources without changing the URL.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    let cancelled = false;
    let player: MediaPlayerClass | null = null;
    let unregisterStats = () => {};
    let onFullscreenChange: (() => void) | null = null;

    // Fresh source: reset the UI-facing quality state; repopulated once the
    // new manifest parses (streamInitialized).
    setItems([]);
    setActiveId(null);
    setMode("auto");
    setAudioItems([]);
    setAudioIndex(0);
    type QualityInternalState =
      | { mode: "auto" }
      | { mode: "manual"; id: string };
    const qualityStateRef: { current: QualityInternalState } = {
      current: { mode: "auto" },
    };
    // Snapshot of whatever was active before a fullscreen-auto-best boost, so
    // exiting fullscreen restores it exactly (a prior manual pin, not just "auto").
    let preFullscreenSnapshot: QualityInternalState | null = null;

    void (async () => {
      const mod = await import("dashjs");
      // dashjs ships as CJS/UMD; the factory may sit on the module or `.default`.
      const dashjs = (mod as { default?: typeof mod }).default ?? mod;
      if (cancelled || !videoRef.current) return;

      // iOS 17.1+ Safari plays MSE via ManagedMediaSource (dash.js auto-detects
      // it). Setting `disableRemotePlayback` is the documented requirement so
      // the element isn't offloaded to AirPlay, which MMS can't stream. Harmless
      // elsewhere.
      try {
        video.disableRemotePlayback = true;
      } catch {
        /* older browsers: property may be read-only/absent */
      }

      player = dashjs.MediaPlayer().create();
      // Must be registered before initialize() so unsupported (e.g. AV1 on
      // iPhone) video representations are excluded from ABR.
      player.registerCustomCapabilitiesFilter(videoRepresentationPlayable);
      player.updateSettings({
        streaming: {
          // dash.js's HTTPLoader retries non-2xx MPD responses by default
          // (3 retries = 4 GETs) and has no status-specific stop point before
          // scheduling them. This VOD manifest is fetched once: a structured
          // refusal must not be retransmitted. Tradeoff: a transient manifest
          // failure also goes straight to the HLS fallback below instead of
          // retrying DASH first; the fallback and manual retry still work.
          retryAttempts: { MPD: 0 },
          // dash.js's default (20s) is shorter than the gateway's budget for
          // a slow googlevideo read (it replaces a revoked URL set or steps
          // down to SABR inside the request). When the client times out first
          // it aborts and restarts the segment from scratch, which is the
          // visible stutter, though the gateway was about to deliver it.
          fragmentRequestTimeout: 35_000,
          abr: {
            // Start above dash.js's low default or a saved bitrate from a
            // previous slow stream. Measured throughput takes over after startup.
            initialBitrate: { video: 4000 },
            // Temporary ceiling until the representation ladder is available.
            maxBitrate: { video: INITIAL_MAX_KBPS },
          },
          buffer: {
            // Bounds the post-seek refill burst: fastSwitch re-fetches this
            // much forward buffer at top quality (22Mbps 2160p ≈ 2.7MB/s), and
            // while that burst saturates the downlink every small fetch a
            // subsequent seek needs queues behind it in the AP/link buffers.
            // 30s (≈80MB burst, ~9s of saturated Wi-Fi) made rapid re-seeks
            // stall for seconds; 12s kept ~4× real-time headroom against
            // stalls while the burst clears in ~3s.
            // EXPERIMENT (see chat): 20s — a smaller step up than the
            // already-rejected 30s, trading some of that rapid-re-seek
            // headroom for a deeper "already buffered, seeks locally" window
            // during normal forward playback. Watch specifically for stalls
            // on RAPID back-to-back seeks (scrub-heavy use), which is the
            // exact case 12s was originally chosen to protect.
            bufferTimeAtTopQuality: 20,
            fastSwitchEnabled: true,
          },
          capabilities: {
            // The MediaCapabilities API rejects YouTube's bare "vp9" codec
            // string as ambiguous, silently dropping the whole VP9 ladder
            // (black video, audio keeps playing). isTypeSupported accepts it.
            useMediaCapabilitiesApi: false,
          },
          text: {
            // The manifest carries caption AdaptationSets for ExoPlayer on the
            // TV, but the web renders captions from its own <track> elements.
            // Left on, dash.js auto-enables a text track and draws a second,
            // always-on caption. Never let it own text rendering here.
            defaultEnabled: false,
          },
        },
      });
      // dash.js plays itself when initialized with autoplay; when the
      // browser's autoplay policy refuses that, start muted instead — except
      // ordinary Watch (`soundOnAutoplay`), which stays paused at the saved
      // sound for the viewer's explicit Play press. Never force playback for
      // a source swap captured while paused.
      const shouldAutoPlay =
        sourceResumePlayingRef.current ?? autoPlayRef.current;
      player.on("playbackNotAllowed", () => {
        if (!shouldAutoPlay || soundOnAutoplay) return;
        void retryAutoplayMuted(video);
      });
      player.on("error", (e: DashErrorEvent) => {
        // A caption track can fail (YouTube's timedtext refuses now and
        // then), and the web player doesn't even render dash.js's own text
        // tracks (defaultEnabled: false above; captions come from <track>
        // instead). A failed "cc" track must not tear down
        // an otherwise-healthy video/audio pipeline.
        if (e.error === "cc") return;
        // Explicit gateway refusals are terminal for this source: do not
        // start the redundant HLS fallback or report them as a generic
        // failure. Read the structured response, never the media error.
        const denial = classifyDashManifestFailure(e.error);
        if (denial) {
          console.warn(
            `[owntube] dash.js manifest refused (${denial}); not falling back to HLS`,
          );
          recordPlayerError(video, `dash.js manifest ${denial}`);
          onFatalErrorRef.current?.(denial);
          return;
        }
        // Say what failed (console and stats for nerds): the fallback that
        // follows is otherwise silent, and the cause is browser-specific.
        const err =
          e.error && typeof e.error === "object"
            ? (e.error as { code?: number | null; message?: string | null })
            : { code: null, message: String(e.error ?? "") };
        const manifestFailure = isDashManifestLoadFailure(e.error);
        // dash.js's manifest error message embeds the signed URL; keep it out
        // of both console and stats for nerds.
        const message = manifestFailure ? null : err.message || null;
        const text = [
          "dash.js",
          err.code != null ? `#${err.code}` : null,
          manifestFailure ? "manifest load failed" : message,
        ]
          .filter(Boolean)
          .join(" ");
        if (manifestFailure) {
          console.warn(
            "[owntube] dash.js manifest error, falling back to HLS:",
            text,
          );
        } else {
          console.warn("[owntube] dash.js error, falling back to HLS:", e);
        }
        recordPlayerError(video, `${text} → HLS`);
        onFatalErrorRef.current?.();
      });

      // Fast-seek plumbing (see SEEK_FAST_MAX_KBPS). Scrub bursts fire many
      // `playbackSeeking` events — the low rung is forced once, and the jump
      // back up runs debounced after the last `playbackSeeked`.
      const setAutoSwitch = (on: boolean) => {
        player?.updateSettings({
          streaming: { abr: { autoSwitchBitrate: { video: on } } },
        });
      };

      // Capture the unfiltered ladder so the startup cap cannot hide a
      // higher rendition from the quality menu or fullscreen-auto-best.
      // Switch calls still need indices from the current filtered ladder.
      let allVideoReps: Representation[] = [];
      const autoCapKbps = () =>
        dashQualityCapKbps(allVideoReps, defaultCapRef.current);
      const applyAutoCap = () => {
        if (qualityStateRef.current.mode !== "auto") return;
        player?.updateSettings({
          streaming: { abr: { maxBitrate: { video: autoCapKbps() } } },
        });
      };
      const bestRepresentationId = (): string | null => {
        let best: Representation | null = null;
        for (const r of allVideoReps) {
          if (!best || r.bitrateInKbit > best.bitrateInKbit) best = r;
        }
        return best?.id ?? null;
      };
      /** Live index of a representation id — only meaningful right after
       *  lifting the cap, since the live array is filtered by whatever
       *  maxBitrate is currently set. */
      const liveIndexForId = (id: string): number => {
        const liveReps = player?.getRepresentationsByType("video") ?? [];
        return liveReps.findIndex((r) => r.id === id);
      };
      /** The single place that actually changes what's rendering — used by
       *  the public setQuality(), and internally by fullscreen-auto-best. */
      const applyQuality = (id: string | null) => {
        if (!player) return;
        if (id === null) {
          qualityStateRef.current = { mode: "auto" };
          setAutoSwitch(true);
          applyAutoCap();
        } else {
          qualityStateRef.current = { mode: "manual", id };
          setAutoSwitch(false);
          // Lift the cap FIRST — the target representation only exists in
          // the live array once nothing is filtering it out.
          player.updateSettings({
            streaming: { abr: { maxBitrate: { video: -1 } } },
          });
          const liveIndex = liveIndexForId(id);
          if (liveIndex >= 0) {
            player.setRepresentationForTypeByIndex("video", liveIndex, true);
          }
        }
        setMode(qualityStateRef.current.mode);
      };
      setQualityImplRef.current = applyQuality;
      // Manifest audio tracks (one per language). Captured at streamInitialized
      // like the video ladder; unlike video reps this list is not re-filtered
      // by the bitrate cap, so plain indices stay valid.
      let audioTracks: MediaInfo[] = [];
      const audioTrackIndexOf = (t: MediaInfo | null | undefined): number => {
        if (!t) return -1;
        return audioTracks.findIndex(
          (x) => x.index === t.index && x.lang === t.lang && x.id === t.id,
        );
      };
      setAudioImplRef.current = (i: number) => {
        const t = audioTracks[i];
        if (t && player) player.setCurrentTrack(t);
      };
      player.on("streamInitialized", () => {
        allVideoReps =
          player?.getRepresentationsByTypeUnfiltered("video") ?? [];
        setItems(
          allVideoReps.map((r) => ({
            id: r.id,
            // By the 16:9 box, as YouTube names it: 1920×960 is "1080p".
            label: qualityLabel(r.width, r.height),
          })),
        );
        audioTracks = player?.getTracksFor("audio") ?? [];
        setAudioItems(
          audioTracks.length > 1
            ? audioTracks.map((t, i) => ({
                label: languageFirstAudioMenuLabel({
                  displayName: t.labels?.[0]?.text ?? null,
                  language: t.lang,
                  qualityFallback: null,
                  index: i,
                }),
              }))
            : [],
        );
        const current = audioTrackIndexOf(player?.getCurrentTrackFor("audio"));
        if (current >= 0) setAudioIndex(current);
        applyAutoCap();
      });
      player.on("currentTrackChanged", (e) => {
        const changed = (e as { newMediaInfo?: MediaInfo }).newMediaInfo;
        if (changed?.type !== "audio") return;
        const i = audioTrackIndexOf(changed);
        if (i >= 0) setAudioIndex(i);
      });
      player.on("qualityChangeRendered", (e) => {
        if (e.mediaType !== "video" || !e.newRepresentation) return;
        setActiveId(e.newRepresentation.id);
      });
      const handleFullscreenChange = () => {
        const fullscreen = Boolean(
          document.fullscreenElement ??
            (
              video as HTMLVideoElement & {
                webkitDisplayingFullscreen?: boolean;
              }
            ).webkitDisplayingFullscreen,
        );
        if (fullscreen && fullscreenAutoBestRef.current) {
          preFullscreenSnapshot = qualityStateRef.current;
          const best = bestRepresentationId();
          if (best !== null) applyQuality(best);
          return;
        }
        if (!fullscreen && preFullscreenSnapshot) {
          const snapshot = preFullscreenSnapshot;
          preFullscreenSnapshot = null;
          applyQuality(snapshot.mode === "manual" ? snapshot.id : null);
          return;
        }
      };
      document.addEventListener("fullscreenchange", handleFullscreenChange);
      onFullscreenChange = handleFullscreenChange;
      let seekActive = false;
      let jumpTimer: number | null = null;
      player.on("playbackSeeking", () => {
        if (jumpTimer !== null) window.clearTimeout(jumpTimer);
        jumpTimer = null;
        if (seekActive) return;
        // In-buffer seeks need no download. Don't replace ready-to-play HD
        // fragments with the fast-seek rung just to show an existing frame.
        const target = video.currentTime;
        const { buffered } = video;
        for (let i = 0; i < buffered.length; i++) {
          if (target >= buffered.start(i) && target < buffered.end(i)) return;
        }
        try {
          const reps = player?.getRepresentationsByType("video") ?? [];
          let low = -1;
          reps.forEach((r, i) => {
            if (
              r.bitrateInKbit <= SEEK_FAST_MAX_KBPS &&
              (low < 0 || r.bitrateInKbit > (reps[low]?.bitrateInKbit ?? 0))
            ) {
              low = i;
            }
          });
          if (low < 0 || reps.length === 0) return;
          seekActive = true;
          setAutoSwitch(false);
          // forceReplace: the seek-target fragment itself loads at the cheap
          // rung instead of the current (possibly 2160p) representation.
          player?.setRepresentationForTypeByIndex("video", low, true);
        } catch {
          /* before streamInitialized (initial position seek): let ABR run */
        }
      });
      player.on("playbackSeeked", () => {
        if (!seekActive) return;
        if (jumpTimer !== null) window.clearTimeout(jumpTimer);
        jumpTimer = window.setTimeout(() => {
          jumpTimer = null;
          seekActive = false;
          try {
            if (qualityStateRef.current.mode === "manual") {
              // A manual pick (or a fullscreen-auto-best boost) must survive
              // the seek's cheap-rung softening — jump back to exactly that
              // representation instead of the throughput-based auto jump.
              // Re-resolve the live index by id rather than trusting a index
              // captured earlier — maxBitrate dynamically re-filters (and
              // re-indexes) the array dash.js exposes.
              const liveIndex = liveIndexForId(qualityStateRef.current.id);
              if (liveIndex >= 0) {
                player?.setRepresentationForTypeByIndex(
                  "video",
                  liveIndex,
                  false,
                );
              }
            } else {
              const reps = player?.getRepresentationsByType("video") ?? [];
              const throughput = player?.getAverageThroughput("video") ?? 0;
              const capKbps = autoCapKbps();
              let jump = -1;
              reps.forEach((r, i) => {
                if (capKbps > 0 && r.bitrateInKbit > capKbps) return;
                if (
                  r.bitrateInKbit < throughput * POST_SEEK_THROUGHPUT_SAFETY &&
                  (jump < 0 ||
                    r.bitrateInKbit > (reps[jump]?.bitrateInKbit ?? 0))
                ) {
                  jump = i;
                }
              });
              if (jump >= 0) {
                player?.setRepresentationForTypeByIndex("video", jump, false);
              }
            }
          } catch {
            /* stream torn down mid-debounce */
          }
          // Only auto mode should have dash.js's own ABR re-enabled — a
          // manual/fullscreen-boost pin must stay pinned through the seek.
          if (qualityStateRef.current.mode === "auto") setAutoSwitch(true);
        }, 200);
      });

      const start = startAtRef.current;
      // Absolute URL: dash.js subsystems (e.g. CmcdController) construct URL
      // objects from the manifest URL and throw on app-relative paths.
      const manifestUrl = new URL(src, window.location.href).toString();
      // NaN, not 0, when there's no resume point: dash.js reads NaN as
      // "unset" (the start for VOD, the live edge for a dynamic manifest),
      // whereas 0 would start a live stream at the oldest segment it lists.
      const instance = player;
      unregisterStats = registerStatsSource(video, () => {
        const v = instance.getCurrentRepresentationForType("video");
        const a = instance.getCurrentRepresentationForType("audio");
        return {
          engine: `dash.js ${instance.getVersion()}`,
          src: manifestUrl,
          width: v?.width,
          height: v?.height,
          frameRate: v?.frameRate,
          videoCodec: v?.codecs ?? undefined,
          audioCodec: a?.codecs ?? undefined,
          bitrateKbps: v ? v.bandwidth / 1000 : undefined,
          bandwidthKbps: instance.getAverageThroughput("video"),
          abr: qualityStateRef.current.mode === "auto" ? "Auto" : "Manual",
          // The whole ladder from streamInitialized, not the cap-filtered list.
          maxRendition: tallest(allVideoReps),
        };
      });
      player.initialize(
        video,
        manifestUrl,
        shouldAutoPlay,
        typeof start === "number" && Number.isFinite(start) && start > 0
          ? start
          : Number.NaN,
      );
      playerRef.current = player;
    })();

    return () => {
      cancelled = true;
      unregisterStats();
      if (onFullscreenChange) {
        document.removeEventListener("fullscreenchange", onFullscreenChange);
      }
      setQualityImplRef.current = () => {};
      setAudioImplRef.current = () => {};
      try {
        player?.destroy();
      } catch {
        /* dash.js can throw if destroyed before init completes */
      }
      playerRef.current = null;
      const v = videoRef.current;
      if (v) {
        v.removeAttribute("src");
        v.load();
      }
    };
  }, [videoRef, src, streamKey]);

  return {
    items,
    activeId,
    mode,
    setQuality,
    audio: {
      items: audioItems,
      index: audioIndex,
      setIndex: setAudioIndexImperative,
    },
  };
}

/** Codec families the browser can use for DASH, before choosing a ladder. */
export function supportedDashVideoFamilies(): ("vp9" | "av01" | "avc")[] {
  const families: ("vp9" | "av01" | "avc")[] = [];
  if (typeof window === "undefined") return families;
  const w = window as unknown as {
    MediaSource?: IsTypeSupported;
    ManagedMediaSource?: IsTypeSupported;
  };
  const ms = w.MediaSource ?? w.ManagedMediaSource;
  if (!ms?.isTypeSupported) return families;
  if (
    ms.isTypeSupported('video/webm; codecs="vp09.00.50.08"') ||
    ms.isTypeSupported('video/webm; codecs="vp9"')
  ) {
    families.push("vp9");
  }
  if (ms.isTypeSupported('video/mp4; codecs="av01.0.08M.08"')) {
    families.push("av01");
  }
  if (ms.isTypeSupported('video/mp4; codecs="avc1.640028"')) {
    families.push("avc");
  }
  return families;
}
