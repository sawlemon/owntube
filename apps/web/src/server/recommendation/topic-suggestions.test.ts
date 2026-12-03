import { describe, expect, it, vi } from "vitest";
import { users, videoTopics, watchHistory } from "@/server/db/schema";
import { upsertUserSettings } from "@/server/settings/profile";
import { createTestDb } from "@/test/db";
import { getTopicSuggestions } from "./topic-suggestions";

const NOW = 1_800_000_000;
const llm = { baseUrl: "http://llm/v1", model: "m", timeoutMs: 1000 };

function setup() {
  const { db, sqlite } = createTestDb();
  const user = db
    .insert(users)
    .values({
      email: "topics@example.com",
      passwordHash: "x",
      createdAt: NOW,
      updatedAt: NOW,
    })
    .returning({ id: users.id })
    .get();
  const add = (
    videoId: string,
    channelId: string,
    tags: string[],
    category: string,
  ) => {
    db.insert(watchHistory)
      .values({
        userId: user.id,
        videoId,
        channelId,
        startedAt: NOW - 86_400,
        durationWatched: 60,
        completed: 1,
        isDeleted: 0,
        createdAt: NOW,
      })
      .run();
    db.insert(videoTopics)
      .values({
        videoId,
        tagsJson: JSON.stringify(tags),
        category,
        fetchedAt: NOW,
      })
      .run();
  };
  add("v1", "UCa", ["rust survival", "pubg"], "Gaming");
  add("v2", "UCb", ["rust survival", "ukulele"], "Gaming");
  add("v3", "UCc", ["pubg"], "Music");
  return { db, sqlite, userId: user.id };
}

const answer = (content: string) =>
  vi.fn(async () => Response.json({ choices: [{ message: { content } }] }));

describe("getTopicSuggestions", () => {
  it("uses the counted tags when no model is configured", async () => {
    const { db, sqlite, userId } = setup();
    const res = await getTopicSuggestions(db, userId, { now: NOW, llm: null });
    expect(res.source).toBe("local");
    expect(res.topics.map((t) => t.topic)).toEqual(["rust survival", "pubg"]);
    expect(res.categories[0]).toEqual({ category: "Gaming", videos: 2 });
    expect(res.coverage).toEqual({ lookedUp: 3, withTags: 3, watched: 3 });
    sqlite.close();
  });

  it("uses the model's topics, and keeps them until the basis grows", async () => {
    const { db, sqlite, userId } = setup();
    const fetchImpl = answer(
      '{"topics":[{"topic":"survival games","videos":3}]}',
    );
    const first = await getTopicSuggestions(db, userId, {
      now: NOW,
      llm,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(first.source).toBe("llm");
    expect(first.topics).toEqual([{ topic: "survival games", videos: 3 }]);
    const again = await getTopicSuggestions(db, userId, {
      now: NOW + 60,
      llm,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(again).toEqual(first);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    sqlite.close();
  });

  it("falls back to the counted tags when the model fails", async () => {
    const { db, sqlite, userId } = setup();
    const fetchImpl = vi.fn(async () => new Response("down", { status: 502 }));
    const res = await getTopicSuggestions(db, userId, {
      now: NOW,
      llm,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(res.source).toBe("local");
    expect(res.topics.length).toBeGreaterThan(0);
    sqlite.close();
  });

  it("leaves out keywords and categories the user already has", async () => {
    const { db, sqlite, userId } = setup();
    upsertUserSettings(db, userId, {
      tasteKeywords: ["Rust Survival", "gaming"],
    });
    const res = await getTopicSuggestions(db, userId, { now: NOW, llm: null });
    expect(res.topics.map((t) => t.topic)).toEqual(["pubg"]);
    expect(res.categories.map((c) => c.category)).toEqual(["Music"]);
    sqlite.close();
  });
});
