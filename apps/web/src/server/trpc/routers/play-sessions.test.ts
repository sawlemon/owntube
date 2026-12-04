import { afterEach, describe, expect, it, vi } from "vitest";
import { users } from "@/server/db/schema";
import { clearSummaryCache } from "@/server/play-sessions/insights-summary";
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

describe("playSessionsRouter.insightsSummary", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    clearSummaryCache();
  });

  const setup = () => {
    const { db, sqlite } = createTestDb();
    const now = Math.floor(Date.now() / 1000);
    const me = db
      .insert(users)
      .values({
        email: "summary-me@example.com",
        passwordHash: "x",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: users.id })
      .get().id;
    importTakeoutPlays(
      db,
      me,
      [3, 2, 1].map((d) => ({
        videoId: "aaaaaaaaaaa",
        channelId: "UC1",
        startedAt: now - d * DAY_S,
        videoTitle: "Video a",
        channelName: "One",
      })),
    );
    return { sqlite, caller: appRouter.createCaller({ db, userId: me }) };
  };

  it("is null, and calls nothing, when no model is configured", async () => {
    vi.stubEnv("OWNTUBE_LLM_BASE_URL", "");
    vi.stubEnv("OWNTUBE_LLM_MODEL", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { sqlite, caller } = setup();
    expect(
      await caller.playSessions.insightsSummary({ timeZone: "UTC" }),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    sqlite.close();
  });

  it("writes a summary once a day per range, and again on refresh", async () => {
    vi.stubEnv("OWNTUBE_LLM_BASE_URL", "http://llm:8317/v1");
    vi.stubEnv("OWNTUBE_LLM_MODEL", "m");
    const body = {
      headline: "You love one video",
      mood: "hyperfixation",
      points: ["One.", "Two.", "Three."],
      tabs: { when: "Evenings." },
    };
    const fetchMock = vi.fn(async () =>
      Response.json({
        choices: [{ message: { content: JSON.stringify(body) } }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { sqlite, caller } = setup();

    const first = await caller.playSessions.insightsSummary({
      timeZone: "UTC",
    });
    expect(first?.headline).toBe("You love one video");
    expect(first?.tabs.repeats).toBeNull();
    await caller.playSessions.insightsSummary({ timeZone: "UTC" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(
      String(
        (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body,
      ),
    );
    expect(sent.messages[1].content).not.toContain("aaaaaaaaaaa");
    expect(sent.messages[1].content).not.toContain("UC1");

    await caller.playSessions.insightsSummary({
      timeZone: "UTC",
      refresh: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    sqlite.close();
  });

  it("is null for a range with no plays, without calling the model", async () => {
    vi.stubEnv("OWNTUBE_LLM_BASE_URL", "http://llm:8317/v1");
    vi.stubEnv("OWNTUBE_LLM_MODEL", "m");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { sqlite, caller } = setup();
    expect(
      await caller.playSessions.insightsSummary({
        timeZone: "UTC",
        sinceMs: Date.now() + 1000,
      }),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    sqlite.close();
  });
});
