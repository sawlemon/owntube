import { describe, expect, it, vi } from "vitest";
import { users, videoTopics, watchHistory } from "@/server/db/schema";
import { createTestDb } from "@/test/db";
import {
  loadFillerTerms,
  parseVerdicts,
  refreshFillerTerms,
  undecidedTerms,
} from "./filler-terms";
import { getTopicSuggestions } from "./topic-suggestions";

const NOW = 1_800_000_000;
const llm = { baseUrl: "http://llm/v1", model: "m", timeoutMs: 1000 };

/** Twelve channels each watched once, their tags shared: "weird" is filler, "dayz" a game. */
function setup() {
  const { db, sqlite } = createTestDb();
  const user = db
    .insert(users)
    .values({
      email: "filler@example.com",
      passwordHash: "x",
      createdAt: NOW,
      updatedAt: NOW,
    })
    .returning({ id: users.id })
    .get();
  for (let i = 0; i < 12; i++) {
    const videoId = `v${String(i).padStart(10, "0")}`;
    db.insert(watchHistory)
      .values({
        userId: user.id,
        videoId,
        channelId: `UC${i}`,
        channelName: `Channel ${i}`,
        videoTitle: `Weird dayz moment ${i}`,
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
        tagsJson: JSON.stringify(["weird", "dayz", `term ${i}a`, `term ${i}b`]),
        category: "Gaming",
        fetchedAt: NOW,
      })
      .run();
  }
  return { db, sqlite, userId: user.id };
}

/** A model that calls "weird" (and only it) filler, everything else a topic. */
function model() {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const asked = String(JSON.parse(String(init?.body)).messages[1].content)
      .split("\n")
      .slice(1);
    const content = JSON.stringify({
      filler: asked.filter((t) => t === "weird"),
      topic: asked.filter((t) => t !== "weird"),
    });
    return Response.json({ choices: [{ message: { content } }] });
  });
}

describe("parseVerdicts", () => {
  it("keeps only the terms that were asked, filler winning a tie", () => {
    const verdicts = parseVerdicts(
      'Here: {"filler":["Weird","made up"],"topic":["dayz","weird"]}',
      ["weird", "dayz"],
    );
    expect([...verdicts]).toEqual([
      ["dayz", false],
      ["weird", true],
    ]);
  });

  it("decides nothing from an answer it cannot read", () => {
    expect(parseVerdicts("sorry", ["weird"]).size).toBe(0);
  });
});

describe("refreshFillerTerms", () => {
  it("learns filler once and the suggestions stop offering it", async () => {
    const { db, sqlite, userId } = setup();
    const before = await getTopicSuggestions(db, userId, {
      now: NOW,
      llm: null,
    });
    expect(before.topics.map((t) => t.topic)).toContain("weird");

    const fetchImpl = model();
    const res = await refreshFillerTerms(db, llm, {
      now: NOW,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      force: true,
    });
    expect(res.filler).toBe(1);
    expect(res.decided).toBeGreaterThan(1);
    expect(loadFillerTerms(db)).toEqual(new Set(["weird"]));

    const after = await getTopicSuggestions(db, userId, {
      now: NOW,
      llm: null,
      refresh: true,
    });
    expect(after.topics.map((t) => t.topic)).not.toContain("weird");
    expect(after.topics.map((t) => t.topic)).toContain("dayz");

    // Nothing already decided is asked again. Dropping "weird" can bring up
    // terms it used to hide ("dayz moment"); only those are new.
    const firstAsked = new Set(
      String(
        JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)).messages[1]
          .content,
      )
        .split("\n")
        .slice(1),
    );
    const next = undecidedTerms(db, NOW);
    expect(next.filter((t) => firstAsked.has(t))).toEqual([]);
    sqlite.close();
  });

  it("does nothing without a model, and waits between runs", async () => {
    const { db, sqlite } = setup();
    expect(await refreshFillerTerms(db, null, { now: NOW })).toEqual({
      decided: 0,
      filler: 0,
    });
    const fetchImpl = model();
    await refreshFillerTerms(db, llm, {
      now: NOW,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      force: true,
    });
    const calls = fetchImpl.mock.calls.length;
    await refreshFillerTerms(db, llm, {
      now: NOW + 60,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl.mock.calls.length).toBe(calls);
    sqlite.close();
  });
});
