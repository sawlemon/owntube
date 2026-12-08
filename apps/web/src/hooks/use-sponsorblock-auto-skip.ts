"use client";

import { useEffect, useRef } from "react";
import type { SponsorBlockSegment } from "@/lib/sponsorblock";
import { createSponsorBlockAutoSkipper } from "@/lib/sponsorblock-auto-skip";
import {
  type SponsorBlockPrefs,
  sponsorBlockModeFor,
} from "@/lib/sponsorblock-prefs";

type PlayerSeekAdapter = {
  currentTime: number;
  paused: boolean;
  canPlay: boolean;
  seeking: boolean;
  seek: (seconds: number) => void;
};

export function useSponsorBlockAutoSkip(input: {
  adapter: PlayerSeekAdapter;
  segments: readonly SponsorBlockSegment[];
  prefs: SponsorBlockPrefs;
  isScrubbing: boolean;
  videoId: string;
}): void {
  const skipperRef = useRef<{
    videoId: string;
    tick: ReturnType<typeof createSponsorBlockAutoSkipper>;
  } | null>(null);
  const { videoId, segments, prefs, isScrubbing } = input;
  const { currentTime, paused, canPlay, seeking, seek } = input.adapter;

  useEffect(() => {
    if (!prefs.enabled) {
      skipperRef.current = null;
      return;
    }
    if (skipperRef.current?.videoId !== videoId) {
      skipperRef.current = { videoId, tick: createSponsorBlockAutoSkipper() };
    }
    if (!canPlay || paused || seeking || isScrubbing) return;
    const decision = skipperRef.current.tick({
      currentTime,
      segments: segments.filter(
        (segment) => sponsorBlockModeFor(prefs, segment.category) === "auto",
      ),
      now: performance.now(),
    });
    if (!decision) return;
    try {
      seek(decision.seekTo);
    } catch {
      // The media engine can reject a seek while switching sources. Playback
      // events will let the skipper try again if we are still in the segment.
    }
  }, [
    currentTime,
    paused,
    canPlay,
    seeking,
    seek,
    isScrubbing,
    prefs,
    segments,
    videoId,
  ]);
}
