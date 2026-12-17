import { describe, expect, it } from "vitest";
import { sanitizeBottomNav } from "@/lib/bottom-nav";
import {
  appSettingsSchema,
  withoutBlockedChannels,
} from "@/server/settings/profile";

describe("withoutBlockedChannels", () => {
  const videos = [
    { videoId: "a", channelId: "UCkeep" },
    { videoId: "b", channelId: "UCblocked" },
    { videoId: "c", channelId: null },
  ];

  it("drops videos from blocked channels", () => {
    expect(
      withoutBlockedChannels(videos, {
        blockedRecommendationChannels: ["UCblocked"],
      }).map((v) => v.videoId),
    ).toEqual(["a", "c"]);
  });

  it("passes everything through without settings or blocks", () => {
    expect(withoutBlockedChannels(videos, null)).toBe(videos);
    expect(
      withoutBlockedChannels(videos, { blockedRecommendationChannels: [] }),
    ).toBe(videos);
  });
});

describe("profiles stored before Save became the playlist picker", () => {
  // The live profile's own values: these must still parse, or every setting
  // falls back to defaults.
  const stored = {
    swipeGestures: { left: "saved", right: "queue" },
    quickActions: ["save", "queue", "watched", "ignore"],
    homeBlocks: [
      { id: "s", type: "saved" },
      { id: "q", type: "queue" },
    ],
    bottomNav: ["home", "subs", "recommended", "saved", "library"],
    sectionPrefs: {
      history: { hideCompleted: false, rowSize: "md" },
      queue: { hideCompleted: false, rowSize: "md" },
      saved: { hideCompleted: false, rowSize: "md" },
    },
  };

  it("still parses, with Save mapped onto the playlist picker", () => {
    const parsed = appSettingsSchema.safeParse(stored);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.swipeGestures).toEqual({ left: "none", right: "queue" });
    expect(parsed.data.quickActions).toEqual([
      "playlist",
      "queue",
      "watched",
      "ignore",
    ]);
    expect(parsed.data.homeBlocks.map((b) => b.id)).toEqual(["q"]);
  });

  it("keeps one Save verb when both were chosen", () => {
    const parsed = appSettingsSchema.parse({
      quickActions: ["save", "playlist", "queue"],
    });
    expect(parsed.quickActions).toEqual(["playlist", "queue"]);
  });
});

describe("bottom bar from a stored Saved tab", () => {
  it("opens Playlists instead", () => {
    expect(sanitizeBottomNav(["home", "saved"])).toEqual(["home", "playlists"]);
    expect(sanitizeBottomNav(["saved", "playlists"])).toEqual(["playlists"]);
  });
});
