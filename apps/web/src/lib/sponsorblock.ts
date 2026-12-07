import { z } from "zod";

/** Skip-type categories supported by the web player. */
export const sponsorBlockCategorySchema = z.enum([
  "sponsor",
  "selfpromo",
  "interaction",
  "intro",
  "outro",
  "preview",
  "hook",
  "music_offtopic",
  "filler",
  "poi_highlight",
  "chapter",
  "exclusive_access",
]);

export type SponsorBlockCategory = z.infer<typeof sponsorBlockCategorySchema>;

export const SPONSORBLOCK_ALL_CATEGORIES = sponsorBlockCategorySchema.options;

export const DEFAULT_SPONSORBLOCK_CATEGORIES: SponsorBlockCategory[] = [
  "sponsor",
  "selfpromo",
  "interaction",
  "intro",
  "outro",
  "preview",
  "hook",
];

export const SPONSORBLOCK_CATEGORY_LABELS: Record<
  SponsorBlockCategory,
  string
> = {
  sponsor: "Sponsor",
  selfpromo: "Self-promotion",
  interaction: "Interaction reminder",
  intro: "Intro",
  outro: "Outro",
  preview: "Preview / recap",
  hook: "Hook",
  music_offtopic: "Non-music in music videos",
  filler: "Filler (aggressive)",
  poi_highlight: "Highlight",
  chapter: "Community chapters",
  exclusive_access: "Exclusive access",
};

export const SPONSORBLOCK_CATEGORY_COLORS: Record<
  SponsorBlockCategory,
  string
> = {
  sponsor: "#00d400",
  selfpromo: "#ffff00",
  interaction: "#d65cff",
  intro: "#00ffff",
  outro: "#657bff",
  preview: "#38b6ff",
  hook: "#91a7d6",
  music_offtopic: "#ff9900",
  filler: "#a874ff",
  poi_highlight: "#ff4c9e",
  chapter: "#ffd983",
  exclusive_access: "#37c99a",
};

export const sponsorBlockModeSchema = z.enum(["off", "mark", "manual", "auto"]);
export const sponsorBlockModesSchema = z.partialRecord(
  sponsorBlockCategorySchema,
  sponsorBlockModeSchema,
);
export type SponsorBlockMode = z.infer<typeof sponsorBlockModeSchema>;
export type SponsorBlockModes = z.infer<typeof sponsorBlockModesSchema>;

export function isSponsorBlockInfoCategory(
  category: SponsorBlockCategory,
): boolean {
  return category === "chapter" || category === "exclusive_access";
}

export const SPONSORBLOCK_ACTION_TYPES = [
  "skip",
  "poi",
  "chapter",
  "full",
] as const;
type SponsorBlockAction = (typeof SPONSORBLOCK_ACTION_TYPES)[number];

function sponsorBlockAction(
  category: SponsorBlockCategory,
): SponsorBlockAction {
  if (category === "poi_highlight") return "poi";
  if (category === "chapter") return "chapter";
  if (category === "exclusive_access") return "full";
  return "skip";
}

export const SPONSORBLOCK_HASH_PREFIX_LENGTH = 4;

export type SponsorBlockSegment = {
  uuid: string;
  category: SponsorBlockCategory;
  startSeconds: number;
  endSeconds: number;
  description?: string;
};

export type SponsorBlockApiSegment = {
  segment?: number[];
  UUID?: string;
  category?: string;
  actionType?: string;
  description?: string;
};

export type SponsorBlockPrefixVideo = {
  videoID?: string;
  hash?: string;
  segments?: SponsorBlockApiSegment[];
};

export function findPrefixResponseForVideo(
  entries: SponsorBlockPrefixVideo[],
  fullHash: string,
  videoId?: string,
): SponsorBlockPrefixVideo | null {
  for (const entry of entries) {
    if (entry.hash === fullHash) return entry;
    if (videoId && entry.videoID === videoId) return entry;
  }
  return null;
}

function parseCategory(raw: string | undefined): SponsorBlockCategory | null {
  if (!raw) return null;
  const parsed = sponsorBlockCategorySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function normalizeSponsorBlockSegments(
  rawSegments: SponsorBlockApiSegment[],
  options: {
    categories: readonly SponsorBlockCategory[];
    durationSeconds?: number;
  },
): SponsorBlockSegment[] {
  const categorySet = new Set(options.categories);
  const maxEnd =
    typeof options.durationSeconds === "number" &&
    Number.isFinite(options.durationSeconds) &&
    options.durationSeconds > 0
      ? options.durationSeconds
      : null;

  const parsed: SponsorBlockSegment[] = [];
  for (const row of rawSegments) {
    const category = parseCategory(row.category);
    if (!category || !categorySet.has(category)) continue;
    const action = sponsorBlockAction(category);
    if ((row.actionType ?? "skip") !== action) continue;
    const uuid = typeof row.UUID === "string" ? row.UUID.trim() : "";
    if (!uuid) continue;
    if (action === "full") {
      parsed.push({ uuid, category, startSeconds: 0, endSeconds: 0 });
      continue;
    }
    const pair = row.segment;
    if (!Array.isArray(pair) || pair.length < 1) continue;
    const startSeconds = pair[0];
    if (!Number.isFinite(startSeconds)) continue;
    if (action === "poi") {
      if (startSeconds < 0 || (maxEnd !== null && startSeconds >= maxEnd))
        continue;
      parsed.push({ uuid, category, startSeconds, endSeconds: startSeconds });
      continue;
    }
    const endSeconds = pair[1];
    if (!Number.isFinite(endSeconds) || endSeconds <= startSeconds) continue;
    const clampedEnd =
      maxEnd === null ? endSeconds : Math.min(endSeconds, maxEnd);
    const clampedStart = Math.max(0, startSeconds);
    if (clampedEnd <= clampedStart) continue;
    parsed.push({
      uuid,
      category,
      startSeconds: clampedStart,
      endSeconds: clampedEnd,
      ...(action === "chapter" && typeof row.description === "string"
        ? { description: row.description.trim() }
        : {}),
    });
  }

  parsed.sort((a, b) => a.startSeconds - b.startSeconds);

  const deduped: SponsorBlockSegment[] = [];
  for (const seg of parsed) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.uuid === seg.uuid) continue;
    deduped.push(seg);
  }
  return deduped;
}

export function segmentAtTime(
  segments: readonly SponsorBlockSegment[],
  timeSeconds: number,
): SponsorBlockSegment | null {
  if (!Number.isFinite(timeSeconds)) return null;
  for (const seg of segments) {
    if (timeSeconds >= seg.startSeconds && timeSeconds < seg.endSeconds) {
      return seg;
    }
  }
  return null;
}

export function categoryLabel(category: SponsorBlockCategory): string {
  return SPONSORBLOCK_CATEGORY_LABELS[category];
}

const SKIP_EPSILON_SECONDS = 0.05;

export function seekTargetAfterSegment(segment: SponsorBlockSegment): number {
  return segment.category === "poi_highlight"
    ? segment.startSeconds
    : segment.endSeconds + SKIP_EPSILON_SECONDS;
}

export type SponsorBlockSkipDecision = {
  segment: SponsorBlockSegment;
  seekTo: number;
};

export function decideSponsorBlockSkip(input: {
  currentTime: number;
  segments: readonly SponsorBlockSegment[];
  skippedUuids: ReadonlySet<string>;
  isScrubbing: boolean;
  enabled: boolean;
  autoSkip: boolean;
  paused: boolean;
}): SponsorBlockSkipDecision | null {
  if (!input.enabled || !input.autoSkip || input.paused || input.isScrubbing) {
    return null;
  }
  const active = findSponsorBlockTarget(
    input.segments,
    input.currentTime,
    input.skippedUuids,
  );
  if (!active) return null;
  return {
    segment: active,
    seekTo: seekTargetAfterSegment(active),
  };
}

export function findSponsorBlockTarget(
  segments: readonly SponsorBlockSegment[],
  time: number,
  skipped: ReadonlySet<string> = new Set(),
): SponsorBlockSegment | undefined {
  if (!Number.isFinite(time)) return undefined;
  return segments.find(
    (segment) =>
      !skipped.has(segment.uuid) &&
      !isSponsorBlockInfoCategory(segment.category) &&
      (segment.category === "poi_highlight"
        ? time < segment.startSeconds
        : time >= segment.startSeconds && time < segment.endSeconds),
  );
}

export function normalizeSponsorBlockCategories(
  input: string[] | undefined,
): SponsorBlockCategory[] {
  if (!input?.length) return [...DEFAULT_SPONSORBLOCK_CATEGORIES];
  const seen = new Set<SponsorBlockCategory>();
  const out: SponsorBlockCategory[] = [];
  for (const raw of input) {
    const parsed = sponsorBlockCategorySchema.safeParse(raw);
    if (!parsed.success || seen.has(parsed.data)) continue;
    seen.add(parsed.data);
    out.push(parsed.data);
  }
  return out.length > 0 ? out : [...DEFAULT_SPONSORBLOCK_CATEGORIES];
}
