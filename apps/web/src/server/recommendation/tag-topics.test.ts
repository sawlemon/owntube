import { describe, expect, it } from "vitest";
import { countTags, localTagTopics, type VideoTags } from "./tag-topics";

const NOW = 1_800_000_000;
const video = (
  channelId: string,
  channelName: string,
  tags: string[],
  category = "Gaming",
): VideoTags => ({
  channelId,
  channelName,
  tags,
  category,
  watchedAt: NOW - 86_400,
});

const tagsOf = (list: { tag: string }[]) => list.map((t) => t.tag);

describe("countTags", () => {
  it("drops a channel's own name and the tags it puts on every upload", () => {
    const kevin = ["kevin", "callmekevin", "funny moments", "gameplay"];
    const { tags } = countTags(
      [
        video("UCk", "Call Me Kevin", [...kevin, "rust survival"]),
        video("UCk", "Call Me Kevin", [...kevin, "wwe 2k20"]),
        video("UCk", "Call Me Kevin", [...kevin, "king kong game"]),
        video("UCc", "chocoTaco", [
          "choco taco",
          "chocotaco pubg",
          "rust survival",
        ]),
      ],
      NOW,
    );
    const names = tagsOf(tags);
    expect(names).toContain("rust survival");
    expect(names).toContain("wwe 2k20");
    expect(names).not.toContain("kevin");
    expect(names).not.toContain("callmekevin");
    expect(names).not.toContain("funny moments");
    expect(names).not.toContain("choco taco");
    expect(names).not.toContain("chocotaco pubg");
    // Seen on two channels, so it leads.
    expect(names[0]).toBe("rust survival");
  });

  it("catches stock tags a much-watched channel uses on a third of its videos", () => {
    // 12 videos: the stock tag on 4 (a third), each game on 1.
    const videos = Array.from({ length: 12 }, (_, i) =>
      video(
        "UCk",
        "Call Me Kevin",
        i < 4 ? ["kevin1811", `hitman ${i}`] : [`hitman ${i}`],
      ),
    );
    const names = tagsOf(countTags(videos, NOW).tags);
    expect(names).not.toContain("kevin1811");
    expect(names).toContain("hitman 0");
  });

  it("leaves a channel's tags alone until it has enough videos to tell", () => {
    const { tags } = countTags(
      [
        video("UCa", "Alpha", ["sourdough"]),
        video("UCa", "Alpha", ["sourdough"]),
      ],
      NOW,
    );
    expect(tagsOf(tags)).toEqual(["sourdough"]);
  });

  it("counts categories, leaving out YouTube's catch-alls", () => {
    const { categories } = countTags(
      [
        video("UCa", "A", [], "Gaming"),
        video("UCb", "B", [], "Gaming"),
        video("UCc", "C", [], "Entertainment"),
        video("UCd", "D", [], "Music"),
      ],
      NOW,
    );
    expect(categories).toEqual([
      { category: "Gaming", videos: 2 },
      { category: "Music", videos: 1 },
    ]);
  });
});

describe("localTagTopics", () => {
  it("keeps tags seen on two channels and skips ones that repeat a pick", () => {
    expect(
      tagsOf(
        localTagTopics([
          { tag: "ukulele tutorial", videos: 9, channels: 4 },
          { tag: "tamil ukulele tutorial", videos: 5, channels: 3 },
          { tag: "one channel series", videos: 8, channels: 1 },
          { tag: "dayz", videos: 6, channels: 2 },
        ]),
      ),
    ).toEqual(["ukulele tutorial", "dayz"]);
  });
});
