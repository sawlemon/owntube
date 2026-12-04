import { describe, expect, it } from "vitest";
import { playSessions, users } from "@/server/db/schema";
import {
  favouriteScore,
  favouriteStats,
  loadFavouriteRewatches,
  looksLikeMusic,
  SITTING_GAP_MS,
  sittings,
  spaceFavourites,
} from "@/server/recommendation/favourites";
import { createTestDb } from "@/test/db";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 4, 12);

const row = (
  videoId: string,
  startedAtMs: number,
  extra: Partial<{
    channelId: string;
    videoTitle: string;
    channelName: string;
  }> = {},
) => ({
  videoId,
  channelId: extra.channelId ?? "UCdrew",
  videoTitle: extra.videoTitle ?? `Video ${videoId}`,
  channelName: extra.channelName ?? "Drew Gooden",
  videoDurationSeconds: 1200,
  startedAtMs,
});

describe("sittings", () => {
  it("counts plays within half an hour as one sitting", () => {
    expect(
      sittings([0, 10 * 60 * 1000, SITTING_GAP_MS + 20 * 60 * 1000, 5 * DAY]),
    ).toEqual([0, SITTING_GAP_MS + 20 * 60 * 1000, 5 * DAY]);
  });
});

describe("looksLikeMusic", () => {
  it("tells songs from talks by title or channel", () => {
    expect(looksLikeMusic("Putaapu Gang Song - Jailer 2", "Sun TV")).toBe(true);
    expect(looksLikeMusic("Ala Bolelo - Lyric Video", "Sun TV")).toBe(true);
    expect(looksLikeMusic("Anything", "Ilaiyaraaja - Topic")).toBe(true);
    expect(
      looksLikeMusic("The Greatest Bad Movie Ever Made", "Drew Gooden"),
    ).toBe(false);
  });
});

describe("favouriteStats and favouriteScore", () => {
  it("keeps only videos with two or more sittings", () => {
    const stats = favouriteStats([
      row("once", NOW - 10 * DAY),
      row("twice", NOW - 10 * DAY),
      row("twice", NOW - 6 * DAY),
      // Same sitting replay does not make a favourite.
      row("loop", NOW - 3 * DAY),
      row("loop", NOW - 3 * DAY + 60_000),
    ]);
    expect(stats.map((s) => s.videoId)).toEqual(["twice"]);
    expect(stats[0]?.sittings).toBe(2);
  });

  it("uses the video's own rhythm once it has two gaps", () => {
    const [s] = favouriteStats([
      row("r", NOW - 30 * DAY),
      row("r", NOW - 20 * DAY),
      row("r", NOW - 10 * DAY),
    ]);
    expect(s?.expectedGapMs).toBe(10 * DAY);
  });

  it("waits out the minimum gap, then ripens towards the usual one", () => {
    const [talk] = favouriteStats([
      row("t", NOW - 20 * DAY),
      row("t", NOW - 1 * DAY),
    ]);
    if (!talk) throw new Error("expected stats");
    expect(favouriteScore(talk, NOW)).toBe(0); // 1 day < 2-day minimum
    const half = favouriteScore(talk, NOW + 1.5 * DAY); // 2.5 of 5 days
    const due = favouriteScore(talk, NOW + 10 * DAY);
    expect(half).toBeGreaterThan(0);
    expect(due).toBeCloseTo(Math.log1p(1));
    expect(half).toBeCloseTo(due / 2);

    const [song] = favouriteStats([
      row("s", NOW - 20 * DAY, { videoTitle: "Muthumani Music Video" }),
      row("s", NOW - 1.2 * DAY, { videoTitle: "Muthumani Music Video" }),
    ]);
    if (!song) throw new Error("expected stats");
    expect(song.music).toBe(true);
    expect(favouriteScore(song, NOW)).toBeGreaterThan(0); // songs may return after a day
  });

  it("ranks more returns higher when both are due", () => {
    const stats = favouriteStats([
      ...[40, 30, 20, 10].map((d) => row("many", NOW - d * DAY)),
      ...[40, 10].map((d) => row("few", NOW - d * DAY)),
    ]);
    const score = (id: string) => {
      const s = stats.find((x) => x.videoId === id);
      if (!s) throw new Error(id);
      return favouriteScore(s, NOW);
    };
    expect(score("many")).toBeGreaterThan(score("few"));
  });
});

describe("spaceFavourites", () => {
  it("puts favourites back at one slot in five and drops the excess", () => {
    const stream = [
      ...Array.from({ length: 5 }, (_, i) => ({ id: `fav${i}`, fav: true })),
      ...Array.from({ length: 9 }, (_, i) => ({ id: `new${i}`, fav: false })),
    ];
    const out = spaceFavourites(stream, (v) => v.fav);
    expect(out).toHaveLength(11);
    // It ends on a fresh pick: favourites past the share are dropped.
    expect(out[out.length - 1]?.fav).toBe(false);
    expect(out.filter((v) => v.fav).map((v) => out.indexOf(v))).toEqual([4, 9]);
  });
});

describe("loadFavouriteRewatches", () => {
  it("offers due favourites from play sessions, however many per channel, not blocked ones", () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const user = db
      .insert(users)
      .values({
        email: "fav@example.com",
        passwordHash: "x",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: users.id })
      .get();
    const nowMs = now * 1000;
    let n = 0;
    const play = (videoId: string, daysAgo: number, channelId = "UCdrew") => ({
      userId: user.id,
      sessionKey: `k${n++}`,
      origin: "takeout",
      videoId,
      channelId,
      videoTitle: `Video ${videoId}`,
      startedAtMs: nowMs - daysAgo * DAY,
      endedAtMs: nowMs - daysAgo * DAY,
      createdAt: now,
      updatedAt: now,
    });
    db.insert(playSessions)
      .values([
        // Five Drew favourites: all of them come (no per-channel cap).
        ...["d1", "d2", "d3", "d4", "d5"].flatMap((v) => [
          play(v, 30),
          play(v, 10),
        ]),
        play("onceonly", 10),
        play("recent", 30),
        play("recent", 0.5),
        play("blocked", 30, "UCblocked"),
        play("blocked", 10, "UCblocked"),
        play("disliked", 30),
        play("disliked", 10),
        { ...play("shortvid", 30), isShort: 1 },
        { ...play("shortvid", 10), isShort: 1 },
      ])
      .run();
    const picks = loadFavouriteRewatches(db, user.id, {
      nowSec: now,
      excludeVideoIds: new Set(["disliked"]),
      blockedChannelIds: new Set(["UCblocked"]),
    });
    // The five due Drew favourites first, then the one watched half a day
    // ago (not due yet, for a high share); the one-off never.
    expect(
      picks
        .map((p) => p.videoId)
        .slice(0, 5)
        .sort(),
    ).toEqual(["d1", "d2", "d3", "d4", "d5"]);
    expect(picks.map((p) => p.videoId).slice(5)).toEqual(["recent"]);
    expect(picks[0]).toMatchObject({
      recommendationReason: { kind: "rewatch" },
      candidateSource: "favourite",
    });
    sqlite.close();
  });
});
