import {
  findSponsorBlockTarget,
  type SponsorBlockSegment,
  type SponsorBlockSkipDecision,
  seekTargetAfterSegment,
} from "@/lib/sponsorblock";

const RETRY_DELAY_MS = 750;
const MAX_ATTEMPTS = 3;

export function createSponsorBlockAutoSkipper() {
  const completedHighlights = new Set<string>();
  let pending:
    | { segment: SponsorBlockSegment; attemptedAt: number; attempts: number }
    | undefined;

  return ({
    currentTime,
    segments,
    now,
  }: {
    currentTime: number;
    segments: readonly SponsorBlockSegment[];
    now: number;
  }): SponsorBlockSkipDecision | null => {
    if (pending) {
      const { segment } = pending;
      if (currentTime >= segment.endSeconds) {
        if (segment.category === "poi_highlight")
          completedHighlights.add(segment.uuid);
        pending = undefined;
      } else if (
        currentTime < segment.startSeconds &&
        segment.category !== "poi_highlight"
      ) {
        pending = undefined;
      }
    }

    const segment = findSponsorBlockTarget(
      segments,
      currentTime,
      completedHighlights,
    );
    if (!segment) {
      pending = undefined;
      return null;
    }
    const previous =
      pending?.segment.uuid === segment.uuid ? pending : undefined;
    if (
      previous &&
      (previous.attempts >= MAX_ATTEMPTS ||
        now - previous.attemptedAt < RETRY_DELAY_MS)
    ) {
      return null;
    }
    // A range is eligible again after leaving it. A seek that doesn't land
    // stays eligible for bounded retries, rather than being marked skipped.
    pending = {
      segment,
      attemptedAt: now,
      attempts: (previous?.attempts ?? 0) + 1,
    };
    return { segment, seekTo: seekTargetAfterSegment(segment) };
  };
}
