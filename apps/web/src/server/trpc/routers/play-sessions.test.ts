import { describe, expect, it } from "vitest";
import { users } from "@/server/db/schema";
import { importTakeoutPlays } from "@/server/play-sessions/store";
import { appRouter } from "@/server/trpc/root";
import { createTestDb } from "@/test/db";

const DAY_S = 24 * 60 * 60;

describe("playSessionsRouter.insights", () => {
  it("reads only the plays at or after sinceMs, and only the caller's", async () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const mk = (email: string) =>
      db
        .insert(users)
        .values({ email, passwordHash: "x", createdAt: now, updatedAt: now })
        .returning({ id: users.id })
        .get().id;
    const me = mk("insights-me@example.com");
    const other = mk("insights-other@example.com");

    const play = (videoId: string, daysAgo: number) => ({
      videoId,
      channelId: "UC1",
      startedAt: now - daysAgo * DAY_S,
      videoTitle: `Video ${videoId}`,
      channelName: "One",
    });
    importTakeoutPlays(db, me, [
      play("aaaaaaaaaaa", 60),
      play("aaaaaaaaaaa", 5),
      play("bbbbbbbbbbb", 3),
    ]);
    importTakeoutPlays(db, other, [play("ccccccccccc", 2)]);

    const caller = appRouter.createCaller({ db, userId: me });
    const all = await caller.playSessions.insights({ timeZone: "UTC" });
    expect(all.totals.plays).toBe(3);
    expect(all.favourites.map((f) => f.videoId)).toEqual(["aaaaaaaaaaa"]);

    const sinceMs = (now - 30 * DAY_S) * 1000;
    const ranged = await caller.playSessions.insights({
      timeZone: "UTC",
      sinceMs,
    });
    expect(ranged.totals.plays).toBe(2);
    expect(ranged.totals.repeatSittings).toBe(0);
    expect(ranged.favourites).toEqual([]);

    await expect(
      caller.playSessions.insights({ timeZone: "UTC", sinceMs: -1 }),
    ).rejects.toThrow();
    sqlite.close();
  });
});
