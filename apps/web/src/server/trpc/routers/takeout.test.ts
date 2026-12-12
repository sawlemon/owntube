import { describe, expect, it } from "vitest";
import { extractTakeout } from "@/lib/takeout-files";
import { playSessions, users, watchHistory } from "@/server/db/schema";
import { appRouter } from "@/server/trpc/root";
import { createTestDb } from "@/test/db";
import { parseTakeoutTitle } from "./takeout";

describe("parseTakeoutTitle", () => {
  it("drops Takeout's verb and keeps the title", () => {
    expect(parseTakeoutTitle("Watched Runaway Truck Ramps Are Weird")).toBe(
      "Runaway Truck Ramps Are Weird",
    );
    expect(parseTakeoutTitle("Vous avez regardé Une vidéo")).toBe("Une vidéo");
  });

  it("has no title for removed videos", () => {
    expect(
      parseTakeoutTitle("Watched https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    ).toBeNull();
    expect(parseTakeoutTitle(undefined)).toBeNull();
  });
});

describe("takeoutRouter", () => {
  it("stores titles and channel names, and fills them in on a re-import", async () => {
    const { db, sqlite } = createTestDb();
    const ts = Math.floor(Date.now() / 1000);
    const user = db
      .insert(users)
      .values({
        email: "takeout-titles@example.com",
        passwordHash: "x",
        createdAt: ts,
        updatedAt: ts,
      })
      .returning({ id: users.id })
      .get();
    // A row from an earlier import that dropped the title.
    db.insert(watchHistory)
      .values({
        userId: user.id,
        videoId: "jNQXAC9IVRw",
        channelId: "UC4QobU6STFB0P71PMvOGN5A",
        startedAt: ts,
        durationWatched: 19,
        completed: 1,
        isDeleted: 0,
        createdAt: ts,
      })
      .run();
    const caller = appRouter.createCaller({ db, userId: user.id });
    const payload = JSON.stringify([
      {
        title: "Watched Me at the zoo",
        titleUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        subtitles: [
          {
            name: "jawed",
            url: "https://www.youtube.com/channel/UC4QobU6STFB0P71PMvOGN5A",
          },
        ],
        time: "2024-01-02T10:00:00.000Z",
      },
      {
        title: "Watched Never Gonna Give You Up",
        titleUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        subtitles: [
          {
            name: "Rick Astley",
            url: "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw",
          },
        ],
        time: "2024-01-03T10:00:00.000Z",
      },
    ]);
    await caller.takeout.importHistory({
      payloadJson: payload,
      replaceExisting: false,
    });
    const rows = db.select().from(watchHistory).all();
    const byId = new Map(rows.map((r) => [r.videoId, r]));
    expect(byId.get("dQw4w9WgXcQ")?.videoTitle).toBe("Never Gonna Give You Up");
    expect(byId.get("dQw4w9WgXcQ")?.channelName).toBe("Rick Astley");
    // The existing row gains the title but keeps its own watch data.
    expect(byId.get("jNQXAC9IVRw")?.videoTitle).toBe("Me at the zoo");
    expect(byId.get("jNQXAC9IVRw")?.channelName).toBe("jawed");
    expect(byId.get("jNQXAC9IVRw")?.startedAt).toBe(ts);
    expect(byId.get("jNQXAC9IVRw")?.durationWatched).toBe(19);
    sqlite.close();
  });

  it("imports takeout watch-history entries", async () => {
    const { db, sqlite } = createTestDb();
    const ts = Math.floor(Date.now() / 1000);
    const user = db
      .insert(users)
      .values({
        email: "takeout@example.com",
        passwordHash: "x",
        createdAt: ts,
        updatedAt: ts,
      })
      .returning({ id: users.id })
      .get();
    const caller = appRouter.createCaller({ db, userId: user.id });
    const payload = JSON.stringify([
      {
        titleUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        subtitles: [
          { url: "https://www.youtube.com/channel/UC38IQsAvIsxxjztdMZQtwHA" },
        ],
        time: "2024-01-02T10:00:00.000Z",
      },
    ]);
    const res = await caller.takeout.importHistory({
      payloadJson: payload,
      replaceExisting: false,
    });
    expect(res.imported).toBe(1);
    const rows = db.select().from(watchHistory).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.videoId).toBe("dQw4w9WgXcQ");
    expect(rows[0]?.completed).toBe(1);
    expect(rows[0]?.durationWatched).toBeGreaterThan(0);
    sqlite.close();
  });

  it("adds no play for an undated record, however often it is imported", async () => {
    const { db, sqlite } = createTestDb();
    const ts = Math.floor(Date.now() / 1000);
    const user = db
      .insert(users)
      .values({
        email: "undated@example.com",
        passwordHash: "x",
        createdAt: ts,
        updatedAt: ts,
      })
      .returning({ id: users.id })
      .get();
    const caller = appRouter.createCaller({ db, userId: user.id });
    const payloadJson = JSON.stringify([
      { titleUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    ]);
    for (let i = 0; i < 2; i++) {
      const res = await caller.takeout.importHistory({
        payloadJson,
        replaceExisting: false,
      });
      expect(res.plays).toBe(0);
    }
    expect(db.select().from(watchHistory).all()).toHaveLength(1);
    expect(db.select().from(playSessions).all()).toHaveLength(0);
    sqlite.close();
  });

  it("imports the record cells the onboarding guide sends", async () => {
    const { db, sqlite } = createTestDb();
    const ts = Math.floor(Date.now() / 1000);
    const user = db
      .insert(users)
      .values({
        email: "guide@example.com",
        passwordHash: "x",
        createdAt: ts,
        updatedAt: ts,
      })
      .returning({ id: users.id })
      .get();
    const caller = appRouter.createCaller({ db, userId: user.id });
    const html = `<html><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">Watched <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">Never Gonna Give You Up</a><br><a href="https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw">Rick Astley</a><br>Jan 1, 2026, 10:00:00 AM CET<br></div></html>`;
    const payload = extractTakeout("watch-history.html", html);
    const res = await caller.takeout.importHistory({
      payloadJson: payload?.chunks[0] ?? "",
      replaceExisting: false,
    });
    expect(res.imported).toBe(1);
    const row = db.select().from(watchHistory).get();
    expect(row?.channelName).toBe("Rick Astley");
    expect(row?.videoTitle).toBe("Never Gonna Give You Up");
    sqlite.close();
  });

  it("keeps one row per video for rewatches and videos already watched here", async () => {
    const { db, sqlite } = createTestDb();
    const ts = Math.floor(Date.now() / 1000);
    const user = db
      .insert(users)
      .values({
        email: "takeout-rewatch@example.com",
        passwordHash: "x",
        createdAt: ts,
        updatedAt: ts,
      })
      .returning({ id: users.id })
      .get();
    db.insert(watchHistory)
      .values({
        userId: user.id,
        videoId: "jNQXAC9IVRw",
        channelId: "UC4QobU6STFB0P71PMvOGN5A",
        startedAt: ts,
        durationWatched: 19,
        completed: 1,
        isDeleted: 0,
        createdAt: ts,
      })
      .run();
    const caller = appRouter.createCaller({ db, userId: user.id });
    const watch = (videoId: string, time: string) => ({
      titleUrl: `https://www.youtube.com/watch?v=${videoId}`,
      subtitles: [
        { url: "https://www.youtube.com/channel/UC38IQsAvIsxxjztdMZQtwHA" },
      ],
      time,
    });
    // Takeout lists every rewatch, newest first.
    const payload = JSON.stringify([
      watch("dQw4w9WgXcQ", "2024-01-03T10:00:00.000Z"),
      watch("jNQXAC9IVRw", "2024-01-02T10:00:00.000Z"),
      watch("dQw4w9WgXcQ", "2024-01-01T10:00:00.000Z"),
    ]);
    const res = await caller.takeout.importHistory({
      payloadJson: payload,
      replaceExisting: false,
    });
    expect(res.imported).toBe(2);
    const rows = db.select().from(watchHistory).all();
    expect(rows).toHaveLength(2);
    const rick = rows.find((r) => r.videoId === "dQw4w9WgXcQ");
    expect(rick?.startedAt).toBe(Date.parse("2024-01-03T10:00:00.000Z") / 1000);
    // The row watched here is left as it was.
    const zoo = rows.find((r) => r.videoId === "jNQXAC9IVRw");
    expect(zoo?.startedAt).toBe(ts);
    expect(zoo?.durationWatched).toBe(19);
    // Every listed watch is kept as a play session, rewatches included, and
    // importing the same file again adds none.
    expect(res.plays).toBe(3);
    const again = await caller.takeout.importHistory({
      payloadJson: payload,
      replaceExisting: false,
    });
    expect(again.plays).toBe(0);
    const plays = db.select().from(playSessions).all();
    expect(plays.filter((p) => p.videoId === "dQw4w9WgXcQ")).toHaveLength(2);
    sqlite.close();
  });

  it("imports watch-history.html entries", async () => {
    const { db, sqlite } = createTestDb();
    const ts = Math.floor(Date.now() / 1000);
    const user = db
      .insert(users)
      .values({
        email: "takeout-html@example.com",
        passwordHash: "x",
        createdAt: ts,
        updatedAt: ts,
      })
      .returning({ id: users.id })
      .get();
    const caller = appRouter.createCaller({ db, userId: user.id });
    const payload = `
      <html><body>
      <div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">
        Vous avez regardé <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">video</a><br>
        <a href="https://www.youtube.com/channel/UC38IQsAvIsxxjztdMZQtwHA">channel</a><br>
        26 avr. 2026, 15:21:15 CEST<br>
      </div>
      </body></html>
    `;
    const res = await caller.takeout.importHistory({
      payloadJson: payload,
      replaceExisting: false,
    });
    expect(res.imported).toBe(1);
    const rows = db.select().from(watchHistory).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.videoId).toBe("dQw4w9WgXcQ");
    expect(rows[0]?.channelId).toBe("UC38IQsAvIsxxjztdMZQtwHA");
    expect(rows[0]?.completed).toBe(1);
    expect(rows[0]?.durationWatched).toBeGreaterThan(0);
    sqlite.close();
  });

  it("imports subscriptions from takeout CSV", async () => {
    const { db, sqlite } = createTestDb();
    const ts = Math.floor(Date.now() / 1000);
    const user = db
      .insert(users)
      .values({
        email: "takeout-subs@example.com",
        passwordHash: "x",
        createdAt: ts,
        updatedAt: ts,
      })
      .returning({ id: users.id })
      .get();
    const caller = appRouter.createCaller({ db, userId: user.id });
    const payload = [
      "ID des chaînes,URL des chaînes,Titres des chaînes",
      "UC-1c7ebjoZoh1yTM6qL3R7g,http://www.youtube.com/channel/UC-1c7ebjoZoh1yTM6qL3R7g,slash anim",
      "UC-86WpU2f7J_es2gWJSuX-w,http://www.youtube.com/channel/UC-86WpU2f7J_es2gWJSuX-w,CryZENx",
    ].join("\n");

    const res = await caller.takeout.importSubscriptions({
      payloadCsv: payload,
      replaceExisting: false,
    });
    expect(res.imported).toBe(2);

    const list = await caller.subscriptions.list();
    const ids = list.map((s) => s.channelId).sort();
    expect(ids).toEqual([
      "UC-1c7ebjoZoh1yTM6qL3R7g",
      "UC-86WpU2f7J_es2gWJSuX-w",
    ]);
    sqlite.close();
  });
});
