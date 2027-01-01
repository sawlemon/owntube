"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PlayerAdapter } from "@/components/player/player-types";
import { useRemotePlayback } from "@/hooks/use-remote-playback";
import {
  AUTOPLAY_MUTED_EVENT,
  clearAutoplayMuted,
  isAutoplayMuted,
} from "@/lib/autoplay-muted";
import { appliedUiVolume, volumeGainFor } from "@/lib/player-volume-gain";
import { castButtonState, isPlayingRemotely } from "@/lib/remote-playback";

export function useNativeAdapter(opts: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  externalVolume: number;
  setExternalVolume: (n: number) => void;
  /** Initial mute state (shorts seed this from the shared audio pref). */
  initialMuted?: boolean;
  /** Shorts autoplay can change mute outside the adapter. */
  followElementMute?: boolean;
  /**
   * Cast this element itself: live streams, and native HLS on iPhone and iPad
   * (a plain URL the receiver fetches). Media Source VOD casts through a
   * separate element with a URL a TV can play instead (see
   * use-cast-handoff.ts).
   */
  castSelf?: boolean;
  mediaKey?: string;
}): PlayerAdapter {
  const { videoRef, audioRef, externalVolume, setExternalVolume } = opts;
  const [, force] = useState(0);
  const bump = useCallback(() => force((x) => x + 1), []);
  const [muted, setMuted] = useState(opts.initialMuted ?? false);
  const muteIntent = useRef(opts.initialMuted ?? false);
  const [autoplayMuted, setAutoplayMuted] = useState(false);
  const [pictureInPicture, setPictureInPicture] = useState(false);
  // Positive UI level to restore on unmute: the level actually heard
  // immediately before muting (captured at mute time, retained through
  // silence), unless the parent genuinely changes the preference while
  // muted. Seeded from the stored preference.
  const lastAudibleUiRef = useRef(
    Math.min(1, Math.max(0, opts.externalVolume)) || 0.48,
  );
  const clampUiVolume = useCallback(
    (n: number) =>
      Number.isFinite(n)
        ? Math.min(1, Math.max(0, n))
        : lastAudibleUiRef.current,
    [],
  );

  const castSelf = opts.castSelf ?? false;
  const remotePlayback = useRemotePlayback(castSelf ? videoRef.current : null);
  const currentSrc = videoRef.current?.currentSrc ?? "";
  const castButton = castButtonState({
    // On iPhone and iPad the picker opens (and casts) even when Safari says no
    // receiver is around (see `pickerAlwaysOpens`), so a castable source always
    // gets the button there, as in Apple's own apps. A Media Source one
    // (`blob:`, live through dash.js) only when a receiver is known, so it
    // doesn't show a disabled button to everyone.
    receiverAvailable:
      castSelf &&
      (remotePlayback.receiverAvailable ||
        (remotePlayback.pickerAlwaysOpens && !currentSrc.startsWith("blob:"))),
    disableRemotePlayback: videoRef.current?.disableRemotePlayback ?? false,
    currentSrc,
  });
  // Has an applied write ever verified against the element gain? Until
  // then (fresh element at gain 1, or iOS ignoring writes) the element
  // readback is not credible and the stored level stands.
  const volumeVerifiedRef = useRef(false);
  // Write one element's gain and record whether it landed. iOS Safari
  // ignores JS volume writes (the getter stays 1): then nothing verifies
  // and the stored UI level remains the shown/requested one — on iOS the
  // physical output level is hardware-owned, not JS-applied.
  const applyVolumeUi = useCallback(
    (el: HTMLMediaElement, mutedNext: boolean, volUi: number, rate: number) => {
      const ui = clampUiVolume(volUi);
      const gain = mutedNext ? 0 : Math.min(1, volumeGainFor(ui, rate, false));
      try {
        el.volume = gain;
        if (Math.abs(el.volume - gain) < 1e-9) volumeVerifiedRef.current = true;
      } catch {
        /* read-only element volume: leave unverified */
      }
    },
    [clampUiVolume],
  );
  // Keep audio native even at high speeds: a suspended Web Audio context can
  // silence an otherwise playing video. Use volume attenuation for peaks.
  const syncCompanionVolume = useCallback(
    (overrides?: { muted?: boolean; volumeUi?: number }) => {
      const v = videoRef.current;
      const a = audioRef.current;
      if (!a) return;
      const m = overrides?.muted ?? muted;
      const volUi = overrides?.volumeUi ?? externalVolume;
      const rate = v?.playbackRate ?? 1;
      try {
        a.muted = m;
      } catch {
        /* ignore */
      }
      applyVolumeUi(a, m, volUi, rate);
    },
    [videoRef, audioRef, externalVolume, muted, applyVolumeUi],
  );

  const applyVideoElementVolume = useCallback(
    (overrides?: { muted?: boolean; volumeUi?: number }) => {
      const v = videoRef.current;
      if (!v) return;
      const m = overrides?.muted ?? muted;
      const volUi = overrides?.volumeUi ?? externalVolume;
      const rate = v.playbackRate ?? 1;
      try {
        v.muted = m || volUi <= 0;
      } catch {
        /* ignore */
      }
      // Always write the gain (0 when muted): a fresh/replaced element
      // defaults to gain 1, and mute alone must silence it on swap.
      applyVolumeUi(v, v.muted, volUi, rate);
    },
    [videoRef, externalVolume, muted, applyVolumeUi],
  );

  // Bootstrap on mount/prop-change/media-key swap only — never on every
  // render, or the stored level would overwrite an external gain change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally trigger-only deps (mount/prop/mediaKey) for bootstrap.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    // While the autoplay fallback owns the mute, the elements stay muted:
    // re-applying the (still unmuted) intent here would undo the policy
    // mute the moment its event lands.
    if (isAutoplayMuted(v)) return;
    syncCompanionVolume();
    if (!audioRef.current) applyVideoElementVolume();
  }, [externalVolume, opts.mediaKey, videoRef.current]);

  // Rate changes remap gain from the live output at event time (audible
  // keeps its heard level; silent follows mute intent).
  // biome-ignore lint/correctness/useExhaustiveDependencies: reads refs/intent at event time; re-subscribes only on element/media-key change.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onRate = () => {
      if (isAutoplayMuted(v)) return;
      const out = audioRef.current ?? v;
      // Own setPlaybackRate already remapped; this no-ops for it and
      // remaps only an external rate change.
      if (!out.muted && out.volume > 0) {
        const ui = appliedUiVolume(out.volume, v.playbackRate ?? 1);
        if (audioRef.current) {
          syncCompanionVolume({ muted: false, volumeUi: ui });
        } else {
          applyVideoElementVolume({ muted: false, volumeUi: ui });
        }
        return;
      }
      const mutedNext = muteIntent.current;
      if (audioRef.current) {
        syncCompanionVolume({ muted: mutedNext });
      } else {
        applyVideoElementVolume({ muted: mutedNext });
      }
    };
    v.addEventListener("ratechange", onRate);
    return () => v.removeEventListener("ratechange", onRate);
  }, [opts.mediaKey, videoRef.current]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new media key replaces the element under the same ref.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const events = [
      "play",
      "pause",
      "timeupdate",
      "seeking",
      "seeked",
      "durationchange",
      "loadedmetadata",
      "progress",
      "ratechange",
      "waiting",
      "playing",
      "canplay",
    ] as const;
    for (const e of events) v.addEventListener(e, bump);
    // An engine/browser gain change must re-render too, or the cached
    // adapter keeps reporting the old level.
    v.addEventListener("volumechange", bump);
    const a = audioRef.current;
    a?.addEventListener("volumechange", bump);
    return () => {
      for (const e of events) v.removeEventListener(e, bump);
      v.removeEventListener("volumechange", bump);
      a?.removeEventListener("volumechange", bump);
    };
  }, [videoRef, audioRef, bump, opts.mediaKey]);

  // Only Shorts treat element mute as a preference (their autoplay hook
  // changes it directly). On watch pages an engine or browser mute must not
  // overwrite the user's choice. Restore it once the page is visible again.
  // The shown mute (`setMuted`) always follows the audible element, though:
  // an external change that only cleared the autoplay bookkeeping left the
  // icon showing muted while the element was audible — and toggleMuted then
  // keyed off intent, so the first click muted the audio without moving
  // the icon. Intent (`muteIntent`) itself is only ever written by explicit
  // adapter actions (setVolume/toggleMuted/shorts reflect), never here.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    // Read the audible output at event time (companion in split playback,
    // else the video element): the ref's element can differ from the one
    // captured when this effect was created.
    const outputEl = () => audioRef.current ?? v;
    // Effective silence of the audible output right now, read off the
    // element only (never the stored `externalVolume` prop): muted flag
    // or zero gain. A muted element still reports its gain, so both count.
    const outputSilent = () => {
      const out = outputEl();
      return out.muted || out.volume <= 0;
    };
    const onAutoplayMuted = () => {
      // The retry dispatches this after its play() resolves, so it can land
      // after the element already became audible again (an unmute behind
      // the adapter's back while playback was starting). Only treat it as
      // the policy fallback while the element is still actually muted;
      // otherwise it is stale and must not resurrect the muted icon.
      if (!outputSilent()) {
        clearAutoplayMuted(v);
        setAutoplayMuted(false);
        setMuted(false);
        return;
      }
      // The fallback muted the element behind the adapter: show the prompt
      // and treat the element as muted, but keep the viewer's mute intent so
      // unmuting the element (including from outside the adapter) is not
      // undone by the restore below.
      setAutoplayMuted(true);
      setMuted(true);
    };
    v.addEventListener(AUTOPLAY_MUTED_EVENT, onAutoplayMuted);

    if (opts.followElementMute) {
      const reflect = () => {
        muteIntent.current = v.muted;
        setMuted(v.muted);
        if (!v.muted) {
          clearAutoplayMuted(v);
          setAutoplayMuted(false);
        }
      };
      v.addEventListener("volumechange", reflect);
      reflect();
      return () => {
        v.removeEventListener("volumechange", reflect);
        v.removeEventListener(AUTOPLAY_MUTED_EVENT, onAutoplayMuted);
      };
    }
    const onVolumeChange = () => {
      // Follow the element both ways: silent -> muted icon, audible ->
      // unmuted icon. Intent is untouched, so a later visibility restore
      // still re-applies the viewer's choice (see `restore`).
      const out = outputEl();
      setMuted(outputSilent());
      if (!outputSilent()) {
        clearAutoplayMuted(v);
        setAutoplayMuted(false);
        const ui = appliedUiVolume(out.volume, v.playbackRate ?? 1);
        if (ui > 0) lastAudibleUiRef.current = ui;
      }
    };
    const restore = () => {
      if (document.visibilityState !== "visible") return;
      if (isAutoplayMuted(v)) return;
      const out = outputEl();
      const expected = muteIntent.current || externalVolume <= 0;
      if (out.muted === expected) return;
      if (audioRef.current) syncCompanionVolume({ muted: expected });
      else applyVideoElementVolume({ muted: expected });
      setMuted(expected);
    };
    const out = outputEl();
    out.addEventListener("volumechange", onVolumeChange);
    // Restore runs on visibility/pageshow only — NOT on volumechange:
    // re-applying intent on every gain change would instantly undo an
    // external change the viewer is hearing (and fight the icon sync).
    document.addEventListener("visibilitychange", restore);
    window.addEventListener("pageshow", restore);
    return () => {
      out.removeEventListener("volumechange", onVolumeChange);
      document.removeEventListener("visibilitychange", restore);
      window.removeEventListener("pageshow", restore);
      v.removeEventListener(AUTOPLAY_MUTED_EVENT, onAutoplayMuted);
    };
  }, [
    opts.followElementMute,
    audioRef,
    videoRef.current,
    externalVolume,
    syncCompanionVolume,
    applyVideoElementVolume,
  ]);

  // macOS/desktop Safari (hls.js over MSE) can leave the `poster` painted over a
  // video that's already decoding, so the frame doesn't show until a seek. Drop
  // the poster once playback starts. React won't re-add it — the poster prop is
  // unchanged across re-renders, so it never re-writes the attribute.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const clearPoster = () => {
      if (v.hasAttribute("poster")) v.removeAttribute("poster");
    };
    if (!v.paused && v.readyState >= 2) clearPoster();
    v.addEventListener("playing", clearPoster);
    v.addEventListener("timeupdate", clearPoster);
    return () => {
      v.removeEventListener("playing", clearPoster);
      v.removeEventListener("timeupdate", clearPoster);
    };
  }, [videoRef.current]);

  // A timing race around MSE handoffs (card-preview → watch navigation, the
  // HLS→dash.js engine swap) can leave Safari playing the audio track while
  // the video decoder sits on its last frame: the clock advances but
  // getVideoPlaybackQuality() stops counting frames, and only a seek recovers
  // it (users discover the 15s-skip button does). Watch for that signature —
  // two consecutive seconds of advancing time with a frozen frame counter —
  // and issue a imperceptible programmatic seek, which re-runs the player's
  // seek path (segment re-fetch + decoder resync) the same way the manual
  // skip does. Cooldown keeps a genuinely video-less stream (none today) from
  // hiccuping the audio more than once per 10s.
  //
  // Not while playing remotely (AirPlay / Remote Playback): the receiver
  // decodes, so the local frame counter is flat by design. Treating that as a
  // freeze nudged the receiver every ~12 s (cooldown + two strikes), each nudge
  // a seek that made the Apple TV rebuffer — the periodic AirPlay stutter.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || typeof v.getVideoPlaybackQuality !== "function") return;
    let lastTime = 0;
    let lastFrames = -1;
    let strikes = 0;
    let lastNudge = 0;
    const iv = window.setInterval(() => {
      if (v.paused || v.seeking || v.readyState < 2 || isPlayingRemotely(v)) {
        strikes = 0;
        lastTime = v.currentTime;
        return;
      }
      const frames = v.getVideoPlaybackQuality().totalVideoFrames;
      const advanced = v.currentTime - lastTime;
      const stalled = frames === lastFrames && advanced > 0.8;
      lastTime = v.currentTime;
      lastFrames = frames;
      if (!stalled) {
        strikes = 0;
        return;
      }
      strikes += 1;
      const now = Date.now();
      if (strikes >= 2 && now - lastNudge > 10_000) {
        lastNudge = now;
        strikes = 0;
        v.currentTime = v.currentTime + 0.01;
      }
    }, 1_000);
    return () => window.clearInterval(iv);
  }, [videoRef.current]);

  // Mirror the video's play/pause into `mediaSession.playbackState` for EVERY
  // block (all of them use this adapter). Without it iOS doesn't know a paused
  // video is paused, so when the native shell — which declares
  // UIBackgroundModes:audio — is backgrounded it activates the audio session
  // and resumes the video the user paused. `useBackgroundPlayback` set this too,
  // but only for the HLS-VOD block; native-muxed (shorts + muxed rungs), split,
  // and live were left unguarded. Setting the same value from both hooks is
  // idempotent for the HLS-VOD case.
  useEffect(() => {
    const v = videoRef.current;
    const ms = typeof navigator !== "undefined" ? navigator.mediaSession : null;
    if (!v || !ms) return;
    const syncPlaybackState = () => {
      ms.playbackState = v.paused ? "paused" : "playing";
    };
    syncPlaybackState();
    v.addEventListener("play", syncPlaybackState);
    v.addEventListener("pause", syncPlaybackState);
    return () => {
      v.removeEventListener("play", syncPlaybackState);
      v.removeEventListener("pause", syncPlaybackState);
    };
  }, [videoRef.current]);

  useEffect(() => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v) return;
    const onStart = () => {
      // Same guard as the sync effect: don't undo the policy mute while the
      // fallback owns it (`playing` fires as muted playback starts). After
      // that, only re-apply when the output is silent: an audible external
      // gain the viewer is hearing must not be overwritten on `playing`.
      // Intent is read live (`muteIntent.current`) and the stored level is
      // the current prop via the latest render's closures — this effect
      // re-subscribes on `muted`, so they are current, not bootstrap-stale.
      if (isAutoplayMuted(v)) return;
      const out = audioRef.current ?? v;
      if (!out.muted && out.volume > 0) return;
      syncCompanionVolume({ muted: muteIntent.current });
      if (!audioRef.current) {
        applyVideoElementVolume({ muted: muteIntent.current });
      }
    };
    v.addEventListener("playing", onStart);
    v.addEventListener("canplay", onStart);
    a?.addEventListener("playing", onStart);
    a?.addEventListener("canplay", onStart);
    return () => {
      v.removeEventListener("playing", onStart);
      v.removeEventListener("canplay", onStart);
      a?.removeEventListener("playing", onStart);
      a?.removeEventListener("canplay", onStart);
    };
  }, [videoRef, audioRef, syncCompanionVolume, applyVideoElementVolume]);

  useEffect(() => {
    const onPiPChange = () => {
      setPictureInPicture(Boolean(document.pictureInPictureElement));
    };
    document.addEventListener("enterpictureinpicture", onPiPChange);
    document.addEventListener("leavepictureinpicture", onPiPChange);
    onPiPChange();
    return () => {
      document.removeEventListener("enterpictureinpicture", onPiPChange);
      document.removeEventListener("leavepictureinpicture", onPiPChange);
    };
  }, []);

  const v = videoRef.current;
  // The slider must show what the element is actually applying, not the
  // stored preference: the adapter maps UI -> gain (power curve, plus
  // speed attenuation above 1x), so read the element back through the
  // inverse curve. Muted elements report 1 (mute is separate state), and
  // an element whose gain was set externally still reads truthfully.
  // `externalVolume` stays the value `setVolume` writes and persists.
  // The one exception is a fresh element before the first sync lands (and
  // iOS, where `volume` writes are ignored and the getter stays 1): there
  // the element's gain 1 is not credible, so show the stored level until
  // an applied write verifies (`volumeVerifiedRef`). Limitation, honestly:
  // on iOS the shown level is the *requested* UI level, not a physically
  // applied gain; the device volume itself is hardware-owned there.
  const outputEl = audioRef.current ?? v;
  const storedUi = clampUiVolume(externalVolume);
  const appliedVolume = (() => {
    if (!outputEl || outputEl.muted) return storedUi;
    if (!Number.isFinite(outputEl.volume)) return storedUi;
    if (!volumeVerifiedRef.current) return storedUi;
    return appliedUiVolume(outputEl.volume, v?.playbackRate ?? 1);
  })();
  // Live effective level for Arrow steps: the same element read as above,
  // at call time — not this render's snapshot — so two keydowns before a
  // re-render step cumulatively from the gain the first press applied.
  const liveVolumeUi = () => {
    const el = audioRef.current ?? videoRef.current;
    if (!el || el.muted) return 0;
    if (!Number.isFinite(el.volume)) return storedUi;
    if (!volumeVerifiedRef.current) return storedUi;
    return appliedUiVolume(el.volume, videoRef.current?.playbackRate ?? 1);
  };
  // Credible positive level of the audible output right now, for capture
  // at mute time: the live element read when verified, else the stored
  // preference (fresh element / iOS read-only volume — requested level,
  // not a claimed physical gain).
  const heardVolumeUi = () => {
    const el = audioRef.current ?? videoRef.current;
    if (!el || el.muted || el.volume <= 0) return null;
    if (!Number.isFinite(el.volume)) return null;
    if (!volumeVerifiedRef.current) return storedUi > 0 ? storedUi : null;
    const ui = appliedUiVolume(el.volume, videoRef.current?.playbackRate ?? 1);
    return ui > 0 ? ui : null;
  };
  // Genuine parent preference change (prop differs from what the adapter
  // last wrote): while muted it replaces the remembered restore level;
  // while audible it is already applied by the bootstrap effect.
  const parentVolumeRef = useRef(storedUi);
  if (parentVolumeRef.current !== storedUi) {
    parentVolumeRef.current = storedUi;
    if (muteIntent.current && storedUi > 0) {
      lastAudibleUiRef.current = storedUi;
    }
  }
  // Single write path for setVolume/adjustVolume: persist, remember any
  // positive level, update intent/icon, clear autoplay fallback on a
  // positive level, and apply to the element within the gesture.
  const applyUiVolume = (rawUi: number) => {
    const ui = clampUiVolume(rawUi);
    setExternalVolume(ui);
    parentVolumeRef.current = ui;
    if (ui > 0) lastAudibleUiRef.current = ui;
    const nextMuted = ui <= 0;
    muteIntent.current = nextMuted;
    setMuted(nextMuted);
    if (!nextMuted) {
      const el = videoRef.current;
      if (el) clearAutoplayMuted(el);
      setAutoplayMuted(false);
    }
    const a = audioRef.current;
    if (a) {
      syncCompanionVolume({ muted: nextMuted, volumeUi: ui });
      if (!nextMuted && videoRef.current && !videoRef.current.paused) {
        void a.play().catch(() => {});
      }
    } else {
      applyVideoElementVolume({ muted: nextMuted, volumeUi: ui });
    }
  };
  const duration =
    v && Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
  const buffered = (() => {
    if (!v || v.buffered.length === 0) return 0;
    let max = 0;
    for (let i = 0; i < v.buffered.length; i++) {
      max = Math.max(max, v.buffered.end(i));
    }
    return max;
  })();

  return {
    paused: v?.paused ?? true,
    waiting:
      v?.readyState !== undefined && v.readyState < 3 && !(v?.paused ?? true),
    canPlay: (v?.readyState ?? 0) >= 2,
    seeking: v?.seeking ?? false,
    duration,
    currentTime: v?.currentTime ?? 0,
    bufferedEnd: buffered,
    volume: appliedVolume,
    muted,
    autoplayMuted: autoplayMuted && muted,
    playbackRate: v?.playbackRate ?? 1,
    play: () => {
      const v = videoRef.current;
      const a = audioRef.current;
      if (!muted && v && !a) {
        applyVideoElementVolume({ muted: false, volumeUi: externalVolume });
      }
      // Start both elements in the same call stack so the user gesture also
      // unlocks the companion <audio> on browsers that gate autoplay per element.
      void v?.play().catch(() => {});
      if (a) {
        syncCompanionVolume();
        void a.play().catch(() => {});
      }
    },
    pause: () => {
      videoRef.current?.pause();
      audioRef.current?.pause();
    },
    togglePaused: () => {
      const el = videoRef.current;
      if (!el) return;
      const a = audioRef.current;
      if (el.paused) {
        if (!muted && !a) {
          applyVideoElementVolume({ muted: false, volumeUi: externalVolume });
        }
        void el.play().catch(() => {});
        if (a) {
          syncCompanionVolume();
          void a.play().catch(() => {});
        }
      } else {
        el.pause();
        a?.pause();
      }
    },
    seek: (t) => {
      const v = videoRef.current;
      const a = audioRef.current;
      if (v) v.currentTime = t;
      if (a) {
        try {
          a.currentTime = t;
        } catch {}
      }
    },
    // Keep preview visual-only for native playback; final seek happens on release.
    seekPreview: () => {},
    setVolume: (n) => {
      applyUiVolume(n);
    },
    adjustVolume: (delta) => {
      // Read the live element level at call time (same source as the
      // rendered `volume`), so rapid repeats accumulate even before a
      // re-render. From muted, steps start at 0 (ArrowUp -> 5%, as before).
      applyUiVolume(liveVolumeUi() + delta);
    },
    toggleMuted: () => {
      // Flip from the live element state (what is heard right now), not a
      // cached intent: after an external change the icon already follows
      // the element, and the click must toggle from there.
      const out = audioRef.current ?? videoRef.current;
      const silent = !out || out.muted || out.volume <= 0;
      const next = autoplayMuted && muted ? false : !silent;
      if (next) {
        // Muting: capture the level actually heard right now (verified
        // element gain, else stored) so unmuting restores it instead of
        // jumping to a possibly-stale stored preference.
        const heard = heardVolumeUi();
        if (heard !== null) lastAudibleUiRef.current = heard;
      }
      muteIntent.current = next;
      setMuted(next);
      if (!next) {
        // Unmuting: restore the captured level (a genuine parent update
        // while muted has already replaced it above).
        applyUiVolume(lastAudibleUiRef.current);
        return;
      }
      const a = audioRef.current;
      if (a) {
        syncCompanionVolume({ muted: true });
      } else {
        applyVideoElementVolume({ muted: true });
      }
    },
    setPlaybackRate: (r) => {
      const v = videoRef.current;
      const a = audioRef.current;
      if (v && a) {
        const resumeAudio = !v.paused && !a.paused;
        if (resumeAudio) a.pause();
        try {
          a.currentTime = v.currentTime;
        } catch {
          /* ignore */
        }
        // Capture the heard UI level BEFORE the rate changes: after the
        // rate assignment the element gain is stale at the old rate, and
        // inverting it at the new rate would misread the level.
        const out = a;
        const heardUi =
          !out.muted && out.volume > 0
            ? appliedUiVolume(out.volume, v.playbackRate ?? 1)
            : null;
        v.playbackRate = r;
        a.playbackRate = r;
        // Remap for the new rate from the live output (same rule as the
        // `ratechange` handler): audible keeps its heard UI level, silent
        // follows mute intent — never the stale stored prop.
        if (heardUi !== null) {
          syncCompanionVolume({ muted: false, volumeUi: heardUi });
        } else {
          syncCompanionVolume({ muted: muteIntent.current });
        }
        if (resumeAudio) void a.play().catch(() => {});
      } else if (v) {
        const heardUi =
          !v.muted && v.volume > 0
            ? appliedUiVolume(v.volume, v.playbackRate ?? 1)
            : null;
        v.playbackRate = r;
        if (heardUi !== null) {
          applyVideoElementVolume({ muted: false, volumeUi: heardUi });
        } else {
          applyVideoElementVolume({ muted: muteIntent.current });
        }
      }
    },
    canPictureInPicture:
      typeof document !== "undefined" &&
      "pictureInPictureEnabled" in document &&
      !videoRef.current?.disablePictureInPicture,
    pictureInPicture,
    togglePictureInPicture: () => {
      const el = videoRef.current;
      if (!el) return;
      if (document.pictureInPictureElement) {
        void document.exitPictureInPicture().catch(() => {});
      } else {
        void el.requestPictureInPicture().catch(() => {});
      }
    },
    castButton,
    castActive: remotePlayback.active,
    // The companion audio in split playback stays local while casting.
    castAudioStaysLocal: Boolean(audioRef.current),
    castError: false,
    showCastPicker: remotePlayback.prompt,
  };
}
