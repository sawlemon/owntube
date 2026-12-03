import { describe, expect, it } from "vitest";
import { suggestKeywords, type WatchedTitle } from "./keyword-suggestions";

const NOW = 1_800_000_000;
const watched = (
  title: string,
  channelName: string,
  daysAgo = 1,
): WatchedTitle => ({
  title,
  channelName,
  watchedAt: NOW - daysAgo * 86_400,
});
const keywords = (list: { keyword: string }[]) => list.map((s) => s.keyword);

describe("suggestKeywords", () => {
  it("finds a topic watched across channels and drops filler words", () => {
    const history = [
      watched("The BEST Ukulele Tutorial for beginners", "Alpha"),
      watched("Ukulele chords you need to know", "Beta"),
      watched("My crazy ukulele collection", "Gamma"),
      watched("Is this the worst ukulele ever?", "Delta"),
    ];
    expect(keywords(suggestKeywords(history, { now: NOW }))).toEqual([
      "ukulele",
    ]);
  });

  it("prefers the phrase over the words it is made of", () => {
    const history = ["One", "Two", "Three", "Four", "Five"].map((ch) =>
      watched(`DJI Osmo Action 5 review by ${ch}`, `Channel ${ch}`),
    );
    expect(keywords(suggestKeywords(history, { now: NOW }))).toEqual([
      "dji osmo action",
    ]);
  });

  it("ignores one channel's series name", () => {
    const history = [1, 2, 3, 4, 5].map((n) =>
      watched(`Kevinverse chapter ${n}`, "Call Me Kevin"),
    );
    expect(suggestKeywords(history, { now: NOW })).toEqual([]);
  });

  it("drops a channel's stock credit but keeps names other channels use too", () => {
    // Sun TV credits "Sun Pictures" on every film song; Anirudh is on them too,
    // and on other channels' videos.
    const history = [
      ...[
        "Jailer",
        "Coolie",
        "Leo",
        "Vikram",
        "Beast",
        "Petta",
        "Darbar",
        "Kaithi",
      ].map((film) =>
        watched(`${film} song | Anirudh | Sun Pictures`, "Sun TV"),
      ),
      watched("Anirudh live concert", "Concerts India"),
      watched("Anirudh interview", "Film Talk"),
      watched("Best of Anirudh", "Music Mix"),
    ];
    const result = keywords(suggestKeywords(history, { now: NOW }));
    expect(result).not.toContain("sun pictures");
    expect(result).not.toContain("pictures");
    expect(result).toContain("anirudh");
  });

  it("leaves out keywords the user already has, and learned filler", () => {
    const history = ["A", "B", "C", "D"].map((ch) =>
      watched(`Steam Deck tips`, `Chan ${ch}`),
    );
    expect(
      keywords(suggestKeywords(history, { now: NOW, exclude: ["Steam Deck"] })),
    ).toEqual(["tips"]);
    expect(
      keywords(
        suggestKeywords(history, {
          now: NOW,
          exclude: ["Steam Deck"],
          filler: new Set(["tips"]),
        }),
      ),
    ).toEqual([]);
  });

  it("ranks recent interests above old ones", () => {
    const history = [
      ...["A", "B", "C", "D"].map((ch) => watched("Bonsai basics", ch, 300)),
      ...["E", "F", "G", "H"].map((ch) => watched("Sourdough basics", ch, 1)),
    ];
    expect(keywords(suggestKeywords(history, { now: NOW }))[0]).toBe(
      "sourdough basics",
    );
  });
});
