import { describe, expect, it, vi } from "vitest";
import * as catalog from "@/server/catalog";
import { users, videoTopics, watchHistory } from "@/server/db/schema";
import { UpstreamUnavailableError } from "@/server/errors/upstream-unavailable";
import { createTestDb } from "@/test/db";
import { fillVideoTopics, videosMissingTopics } from "./topic-fill";

function setup(videoIds: string[]) {
  const { db, sqlite } = createTestDb();
  const ts = 1_800_000_000;
  const user = db
    .insert(users)
    .values({
      email: "fill@example.com",
      passwordHash: "x",
      createdAt: ts,
      updatedAt: ts,
    })
    .returning({ id: users.id })
    .get();
  videoIds.forEach((videoId, i) => {
    db.insert(watchHistory)
      .values({
        userId: user.id,
        videoId,
        channelId: "UCx",
        startedAt: ts + i,
        durationWatched: 60,
        completed: 1,
        isDeleted: 0,
        createdAt: ts + i,
      })
      .run();
  });
  return { db, sqlite };
}

describe("fillVideoTopics", () => {
  it("fills the most recently watched videos first and stores tags and category", async () => {
    const { db, sqlite } = setup(["old", "mid", "new"]);
    expect(videosMissingTopics(db, 2)).toEqual(["new", "mid"]);
    const res = await fillVideoTopics(
      db,
      10,
      async (id) => ({ tags: [`${id} tag`], category: "Gaming" }),
      0,
    );
    expect(res).toEqual({ filled: 3, gone: 0, stopped: false });
    const row = db
      .select()
      .from(videoTopics)
      .all()
      .find((r) => r.videoId === "new");
    expect(JSON.parse(row?.tagsJson ?? "[]")).toEqual(["new tag"]);
    expect(row?.category).toBe("Gaming");
    expect(videosMissingTopics(db, 10)).toEqual([]);
    sqlite.close();
  });

  it("fetches topics with background priority by default", async () => {
    const spy = vi
      .spyOn(catalog, "fetchVideoTopics")
      .mockResolvedValue({ tags: ["tag"] });
    const { db, sqlite } = setup(["topic000001"]);
    const res = await fillVideoTopics(db, 10, undefined, 0);
    expect(res.filled).toBe(1);
    expect(spy).toHaveBeenCalledWith("topic000001", {
      priority: "background",
    });
    vi.restoreAllMocks();
    sqlite.close();
  });

  it("marks a gone video so it is not asked for again", async () => {
    const { db, sqlite } = setup(["gone"]);
    const res = await fillVideoTopics(
      db,
      10,
      async () => ({ tags: [], gone: true }),
      0,
    );
    expect(res).toEqual({ filled: 0, gone: 1, stopped: false });
    expect(videosMissingTopics(db, 10)).toEqual([]);
    sqlite.close();
  });

  it("stops when YouTube refuses, and gives a stuck video up after three runs", async () => {
    const { db, sqlite } = setup(["after", "stuck"]);
    const failures = new Map<string, number>();
    const fetch = async (id: string) => {
      if (id === "stuck") throw new UpstreamUnavailableError("try again later");
      return { tags: ["x"] };
    };
    for (let run = 0; run < 2; run++) {
      const res = await fillVideoTopics(db, 1, fetch, 0, failures);
      expect(res.stopped).toBe(true);
      expect(res.reason).toBe("try again later");
      expect(videosMissingTopics(db, 10)).toEqual(["stuck", "after"]);
    }
    const third = await fillVideoTopics(db, 1, fetch, 0, failures);
    expect(third).toEqual({ filled: 0, gone: 1, stopped: false });
    expect(videosMissingTopics(db, 10)).toEqual(["after"]);
    sqlite.close();
  });
});
