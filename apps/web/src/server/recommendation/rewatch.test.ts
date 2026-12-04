import { describe, expect, it } from "vitest";
import { users, watchHistory } from "@/server/db/schema";
import {
  interleaveRewatches,
  loadRewatchCandidates,
  REWATCH_MIN_GAP_SECONDS,
} from "@/server/recommendation/rewatch";
import { createTestDb } from "@/test/db";

const v = (videoId: string) => ({ videoId });

describe("interleaveRewatches", () => {
  it("puts one rewatch in every fourth slot", () => {
    const fresh = ["a", "b", "c", "d", "e", "f"].map(v);
    const out = interleaveRewatches(fresh, ["x", "y"].map(v), 4);
    expect(out.map((o) => o.videoId)).toEqual([
      "a",
      "b",
      "c",
      "x",
      "d",
      "e",
      "f",
      "y",
    ]);
  });

  it("keeps a video that is also a fresh pick where the ranking put it", () => {
    const out = interleaveRewatches(["a", "b", "c"].map(v), ["b", "x"].map(v));
    expect(out.map((o) => o.videoId)).toEqual(["a", "b", "c", "x"]);
  });
});

describe("loadRewatchCandidates", () => {
  it("offers finished long-form videos, not recent, disliked or blocked ones", () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const old = now - REWATCH_MIN_GAP_SECONDS - 3600;
    const user = db
      .insert(users)
      .values({
        email: "rewatch@example.com",
        passwordHash: "x",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: users.id })
      .get();
    const row = (
      videoId: string,
      extra: Partial<typeof watchHistory.$inferInsert> = {},
    ) => ({
      userId: user.id,
      videoId,
      channelId: "UCkevin",
      channelName: "Call Me Kevin",
      startedAt: old,
      completed: 1,
      videoDurationSeconds: 900,
      videoTitle: `Video ${videoId}`,
      createdAt: now,
      ...extra,
    });
    db.insert(watchHistory)
      .values([
        row("rewatchme01"),
        row("justwatched", { startedAt: now - 60 }),
        row("unfinished1", { completed: 0 }),
        row("ashortvideo", { isShort: 1 }),
        row("dislikedvid"),
        row("blockedchan", { channelId: "UCblocked" }),
      ])
      .run();

    const picks = loadRewatchCandidates(db, user.id, {
      nowSec: now,
      excludeVideoIds: new Set(["dislikedvid"]),
      blockedChannelIds: new Set(["UCblocked"]),
    });
    expect(picks.map((p) => p.videoId)).toEqual(["rewatchme01"]);
    expect(picks[0]).toMatchObject({
      title: "Video rewatchme01",
      channelName: "Call Me Kevin",
      durationSeconds: 900,
      recommendationReason: { kind: "rewatch" },
      candidateSource: "rewatch",
    });
    sqlite.close();
  });

  it("caps the picks from one channel", () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const user = db
      .insert(users)
      .values({
        email: "rewatch-cap@example.com",
        passwordHash: "x",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: users.id })
      .get();
    db.insert(watchHistory)
      .values(
        Array.from({ length: 12 }, (_, i) => ({
          userId: user.id,
          videoId: `kevinvid${String(i).padStart(3, "0")}`,
          channelId: "UCkevin",
          startedAt: now - REWATCH_MIN_GAP_SECONDS - 3600 - i,
          completed: 1,
          videoTitle: `Kevin ${i}`,
          createdAt: now,
        })),
      )
      .run();
    const picks = loadRewatchCandidates(db, user.id, {
      nowSec: now,
      excludeVideoIds: new Set(),
      blockedChannelIds: new Set(),
    });
    expect(picks).toHaveLength(8);
    sqlite.close();
  });
});
