import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db";
import { writeCache } from "./video-cache";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("video cache logging", () => {
  it("writes rows without an info-level log line", () => {
    vi.stubEnv("LOG_LEVEL", "info");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { db, sqlite } = createTestDb();

    writeCache(db, "home-feed:v1:1:US:1", "owntube", [{ videoId: "a" }], "home");

    expect(log).not.toHaveBeenCalled();
    sqlite.close();
  });
});
