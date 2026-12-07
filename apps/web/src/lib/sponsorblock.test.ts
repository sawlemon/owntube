import { describe, expect, it } from "vitest";
import {
  decideSponsorBlockSkip,
  findPrefixResponseForVideo,
  findSponsorBlockTarget,
  normalizeSponsorBlockCategories,
  normalizeSponsorBlockSegments,
  seekTargetAfterSegment,
  segmentAtTime,
} from "@/lib/sponsorblock";
import {
  hashPrefixForVideoId,
  sha256VideoIdHex,
} from "@/lib/sponsorblock-hash";
import {
  enabledSponsorBlockCategories,
  sponsorBlockModeFor,
  sponsorBlockPrefsFromAppSettings,
} from "@/lib/sponsorblock-prefs";

const TEST_VIDEO_ID = "dQw4w9WgXcQ";

describe("sponsorblock hash", () => {
  it("computes stable SHA-256 for video id", () => {
    const hash = sha256VideoIdHex(TEST_VIDEO_ID);
    expect(hash).toHaveLength(64);
    expect(hashPrefixForVideoId(TEST_VIDEO_ID, 4)).toBe(hash.slice(0, 4));
  });

  it("finds matching entry from prefix bulk response", () => {
    const fullHash = sha256VideoIdHex(TEST_VIDEO_ID);
    const entries = [
      {
        videoID: "other",
        hash: "abc123",
        segments: [],
      },
      {
        videoID: TEST_VIDEO_ID,
        hash: fullHash,
        segments: [
          {
            segment: [10, 20],
            UUID: "seg-1",
            category: "sponsor",
            actionType: "skip",
          },
        ],
      },
    ];
    const match = findPrefixResponseForVideo(entries, fullHash, TEST_VIDEO_ID);
    expect(match?.hash).toBe(fullHash);
    expect(match?.segments).toHaveLength(1);
  });
});

describe("normalizeSponsorBlockSegments", () => {
  it("keeps skip segments in enabled categories", () => {
    const out = normalizeSponsorBlockSegments(
      [
        {
          segment: [1, 5],
          UUID: "a",
          category: "sponsor",
          actionType: "skip",
        },
        {
          segment: [6, 10],
          UUID: "b",
          category: "intro",
          actionType: "skip",
        },
        {
          segment: [11, 15],
          UUID: "c",
          category: "filler",
          actionType: "skip",
        },
        {
          segment: [16, 20],
          UUID: "d",
          category: "sponsor",
          actionType: "mute",
        },
      ],
      { categories: ["sponsor", "intro"] },
    );
    expect(out).toHaveLength(2);
    expect(out[0]?.category).toBe("sponsor");
    expect(out[1]?.category).toBe("intro");
  });

  it("clamps segments to duration when provided", () => {
    const out = normalizeSponsorBlockSegments(
      [
        {
          segment: [90, 120],
          UUID: "a",
          category: "sponsor",
          actionType: "skip",
        },
      ],
      { categories: ["sponsor"], durationSeconds: 100 },
    );
    expect(out[0]?.endSeconds).toBe(100);
  });

  it("rejects invalid segments", () => {
    const out = normalizeSponsorBlockSegments(
      [
        {
          segment: [10, 5],
          UUID: "a",
          category: "sponsor",
          actionType: "skip",
        },
        { segment: [1, 2], UUID: "", category: "sponsor", actionType: "skip" },
      ],
      { categories: ["sponsor"] },
    );
    expect(out).toHaveLength(0);
  });
});

describe("segmentAtTime", () => {
  const segments = normalizeSponsorBlockSegments(
    [
      {
        segment: [10, 20],
        UUID: "a",
        category: "sponsor",
        actionType: "skip",
      },
    ],
    { categories: ["sponsor"] },
  );

  it("returns segment when time is inside range", () => {
    expect(segmentAtTime(segments, 15)?.uuid).toBe("a");
  });

  it("returns null outside range", () => {
    expect(segmentAtTime(segments, 5)).toBeNull();
    expect(segmentAtTime(segments, 20)).toBeNull();
  });
});

describe("decideSponsorBlockSkip", () => {
  const segments = normalizeSponsorBlockSegments(
    [
      {
        segment: [10, 20],
        UUID: "a",
        category: "sponsor",
        actionType: "skip",
      },
    ],
    { categories: ["sponsor"] },
  );

  it("only skips non-music segments when the category is selected", () => {
    const raw = [
      {
        segment: [0, 21],
        UUID: "test-non-music",
        category: "music_offtopic",
        actionType: "skip",
      },
    ];
    const decisionFor = (categories?: string[]) =>
      decideSponsorBlockSkip({
        currentTime: 8,
        segments: normalizeSponsorBlockSegments(raw, {
          categories: normalizeSponsorBlockCategories(categories),
        }),
        skippedUuids: new Set(),
        isScrubbing: false,
        enabled: true,
        autoSkip: true,
        paused: false,
      });

    expect(decisionFor()).toBeNull();
    expect(decisionFor(["music_offtopic"])?.seekTo).toBeGreaterThan(21);
  });

  it("skips when inside segment and enabled", () => {
    const decision = decideSponsorBlockSkip({
      currentTime: 12,
      segments,
      skippedUuids: new Set(),
      isScrubbing: false,
      enabled: true,
      autoSkip: true,
      paused: false,
    });
    expect(decision?.segment.uuid).toBe("a");
    expect(decision?.seekTo).toBeGreaterThan(20);
  });

  it("does not skip when already skipped", () => {
    const decision = decideSponsorBlockSkip({
      currentTime: 12,
      segments,
      skippedUuids: new Set(["a"]),
      isScrubbing: false,
      enabled: true,
      autoSkip: true,
      paused: false,
    });
    expect(decision).toBeNull();
  });

  it("does not skip while scrubbing", () => {
    const decision = decideSponsorBlockSkip({
      currentTime: 12,
      segments,
      skippedUuids: new Set(),
      isScrubbing: true,
      enabled: true,
      autoSkip: true,
      paused: false,
    });
    expect(decision).toBeNull();
  });

  it("does not skip when disabled or paused", () => {
    expect(
      decideSponsorBlockSkip({
        currentTime: 12,
        segments,
        skippedUuids: new Set(),
        isScrubbing: false,
        enabled: false,
        autoSkip: true,
        paused: false,
      }),
    ).toBeNull();
    expect(
      decideSponsorBlockSkip({
        currentTime: 12,
        segments,
        skippedUuids: new Set(),
        isScrubbing: false,
        enabled: true,
        autoSkip: true,
        paused: true,
      }),
    ).toBeNull();
  });
});

describe("SponsorBlock category modes", () => {
  it("preserves legacy category selections and their auto-skip setting", () => {
    const prefs = sponsorBlockPrefsFromAppSettings({
      sponsorBlockCategories: ["sponsor", "intro"],
      sponsorBlockAutoSkip: false,
      sponsorBlockModes: { music_offtopic: "auto", intro: "off" },
    });
    expect(sponsorBlockModeFor(prefs, "sponsor")).toBe("mark");
    expect(sponsorBlockModeFor(prefs, "music_offtopic")).toBe("auto");
    expect(enabledSponsorBlockCategories(prefs)).toEqual([
      "sponsor",
      "music_offtopic",
    ]);
  });

  it("leaves every category off if all selected categories are switched off", () => {
    const prefs = sponsorBlockPrefsFromAppSettings({
      sponsorBlockCategories: ["sponsor"],
      sponsorBlockModes: { sponsor: "off" },
    });
    expect(enabledSponsorBlockCategories(prefs)).toEqual([]);
  });

  it("does not allow chapters or whole-video labels to trigger a skip", () => {
    const prefs = sponsorBlockPrefsFromAppSettings({
      sponsorBlockModes: { chapter: "auto", exclusive_access: "manual" },
    });
    expect(sponsorBlockModeFor(prefs, "chapter")).toBe("mark");
    expect(sponsorBlockModeFor(prefs, "exclusive_access")).toBe("mark");
    const marks = normalizeSponsorBlockSegments(
      [
        {
          UUID: "test-chapter",
          category: "chapter",
          actionType: "chapter",
          segment: [2, 10],
          description: " Chapter title ",
        },
        {
          UUID: "test-full",
          category: "exclusive_access",
          actionType: "full",
          segment: [0, 0],
        },
      ],
      { categories: enabledSponsorBlockCategories(prefs) },
    );
    expect(marks).toHaveLength(2);
    expect(segmentAtTime(marks, 4)?.description).toBe("Chapter title");
    expect(findSponsorBlockTarget(marks, 4)).toBeUndefined();
  });

  it("jumps to a highlight rather than treating it as a range to skip", () => {
    const marks = normalizeSponsorBlockSegments(
      [
        {
          UUID: "test-highlight",
          category: "poi_highlight",
          actionType: "poi",
          segment: [42],
        },
      ],
      { categories: ["poi_highlight"], durationSeconds: 60 },
    );
    const highlight = findSponsorBlockTarget(marks, 8);
    expect(highlight && seekTargetAfterSegment(highlight)).toBe(42);
    expect(findSponsorBlockTarget(marks, 42)).toBeUndefined();
    expect(
      findSponsorBlockTarget(marks, 8, new Set(["test-highlight"])),
    ).toBeUndefined();
  });

  it("finds an overlapping segment that has not already been skipped", () => {
    const marks = normalizeSponsorBlockSegments(
      [
        { UUID: "test-intro", category: "intro", segment: [0, 10] },
        {
          UUID: "test-non-music",
          category: "music_offtopic",
          segment: [5, 21],
        },
      ],
      { categories: ["intro", "music_offtopic"] },
    );
    expect(
      findSponsorBlockTarget(marks, 8, new Set(["test-intro"]))?.uuid,
    ).toBe("test-non-music");
  });
});
