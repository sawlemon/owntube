import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { playSessions, users } from "@/server/db/schema";
import {
  deletePlaySessionsForVideo,
  exportPlaySessions,
  importTakeoutPlays,
  type PlaySessionInput,
  recordPlaySession,
} from "@/server/play-sessions/store";
import { createTestDb } from "@/test/db";

function setup() {
  const { db, sqlite } = createTestDb();
  const now = Math.floor(Date.now() / 1000);
  const user = db
    .insert(users)
    .values({
      email: "plays@example.com",
      passwordHash: "x",
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: users.id })
    .get();
  return { db, sqlite, userId: user.id };
}

const report = (over: Partial<PlaySessionInput>): PlaySessionInput => ({
  sessionKey: "session-0001",
  videoId: "jNQXAC9IVRw",
  channelId: "UC4QobU6STFB0P71PMvOGN5A",
  videoTitle: "Me at the zoo",
  startedAtMs: 1_000_000,
  endedAtMs: 1_015_000,
  watchedSeconds: 10,
  seekCount: 1,
  endPositionSeconds: 10,
  volume: 0.5,
  deviceClass: "phone",
  source: "home",
  ...over,
});

describe("recordPlaySession", () => {
  it("merges reports of one sitting: counters grow, the newest report sets the moment", () => {
    const { db, sqlite, userId } = setup();
    recordPlaySession(db, userId, report({}), {
      mode: "comfort",
      favouriteShare: 0.75,
    });
    // The mode is the one the sitting began in, whatever comes later.
    recordPlaySession(
      db,
      userId,
      report({
        endedAtMs: 1_030_000,
        watchedSeconds: 19,
        endPositionSeconds: 19,
        volume: 0.8,
      }),
      { mode: "explore", favouriteShare: 0 },
    );
    // A late, older report (keepalive on page hide) must not roll anything back.
    recordPlaySession(
      db,
      userId,
      report({
        endedAtMs: 1_020_000,
        watchedSeconds: 12,
        endPositionSeconds: 12,
        volume: 0.1,
        seekCount: 3,
      }),
    );
    const rows = db.select().from(playSessions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      origin: "live",
      watchedSeconds: 19,
      endPositionSeconds: 19,
      volume: 0.8,
      seekCount: 3,
      endedAtMs: 1_030_000,
      deviceClass: "phone",
      source: "home",
      homeMode: "comfort",
      favouriteShare: 0.75,
    });
    sqlite.close();
  });

  it("keeps separate sittings apart and never moves one to another video", () => {
    const { db, sqlite, userId } = setup();
    recordPlaySession(db, userId, report({}));
    recordPlaySession(db, userId, report({ sessionKey: "session-0002" }));
    recordPlaySession(
      db,
      userId,
      report({ videoId: "otherVideo1", watchedSeconds: 500 }),
    );
    const rows = db.select().from(playSessions).all();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.videoId === "jNQXAC9IVRw")).toBe(true);
    expect(rows.every((r) => r.watchedSeconds === 10)).toBe(true);
    sqlite.close();
  });
});

describe("importTakeoutPlays", () => {
  it("adds each listed watch once, however often the file is imported", () => {
    const { db, sqlite, userId } = setup();
    const plays = [
      {
        videoId: "a",
        channelId: "UCa",
        startedAt: 100,
        videoTitle: "A",
        channelName: "Ca",
      },
      {
        videoId: "a",
        channelId: "UCa",
        startedAt: 900,
        videoTitle: "A",
        channelName: "Ca",
      },
      {
        videoId: "b",
        channelId: "UCb",
        startedAt: 500,
        videoTitle: "B",
        channelName: "Cb",
      },
    ];
    expect(importTakeoutPlays(db, userId, plays)).toBe(3);
    expect(importTakeoutPlays(db, userId, plays)).toBe(0);
    const exported = exportPlaySessions(db, userId);
    expect(exported.map((r) => [r.videoId, r.playNumber])).toEqual([
      ["a", 1],
      ["b", 1],
      ["a", 2],
    ]);
    expect(exported[0]?.origin).toBe("takeout");
    sqlite.close();
  });
});

describe("deletePlaySessionsForVideo", () => {
  it("removes every sitting of that video only", () => {
    const { db, sqlite, userId } = setup();
    recordPlaySession(db, userId, report({}));
    recordPlaySession(
      db,
      userId,
      report({ sessionKey: "session-0003", videoId: "keepThis001" }),
    );
    deletePlaySessionsForVideo(db, userId, "jNQXAC9IVRw");
    const left = db
      .select({ v: playSessions.videoId })
      .from(playSessions)
      .where(eq(playSessions.userId, userId))
      .all();
    expect(left).toEqual([{ v: "keepThis001" }]);
    sqlite.close();
  });
});
