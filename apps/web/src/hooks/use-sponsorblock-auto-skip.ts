"use client";

import { useEffect, useRef } from "react";
import type { SponsorBlockSegment } from "@/lib/sponsorblock";
import { decideSponsorBlockSkip } from "@/lib/sponsorblock";
import {
  type SponsorBlockPrefs,
  sponsorBlockModeFor,
} from "@/lib/sponsorblock-prefs";

type PlayerSeekAdapter = {
  currentTime: number;
  paused: boolean;
  seek: (seconds: number) => void;
};

export function useSponsorBlockAutoSkip(input: {
  adapter: PlayerSeekAdapter;
  segments: readonly SponsorBlockSegment[];
  prefs: SponsorBlockPrefs;
  isScrubbing: boolean;
  videoId: string;
}): void {
  const skippedRef = useRef<Set<string>>(new Set());
  const skipScopeKey = `${input.videoId}:${input.segments.length}`;
  const skipScopeKeyRef = useRef(skipScopeKey);
  if (skipScopeKeyRef.current !== skipScopeKey) {
    skippedRef.current.clear();
    skipScopeKeyRef.current = skipScopeKey;
  }

  const { currentTime, paused, seek } = input.adapter;

  useEffect(() => {
    const decision = decideSponsorBlockSkip({
      currentTime,
      segments: input.segments.filter(
        (segment) =>
          sponsorBlockModeFor(input.prefs, segment.category) === "auto",
      ),
      skippedUuids: skippedRef.current,
      isScrubbing: input.isScrubbing,
      enabled: input.prefs.enabled,
      autoSkip: true,
      paused,
    });
    if (!decision) return;
    skippedRef.current.add(decision.segment.uuid);
    seek(decision.seekTo);
  }, [
    currentTime,
    paused,
    seek,
    input.isScrubbing,
    input.prefs,
    input.segments,
  ]);
}
