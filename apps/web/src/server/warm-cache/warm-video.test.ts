import { afterEach, describe, expect, it, vi } from "vitest";
import * as catalog from "@/server/catalog";
import type { VideoDetail } from "@/server/catalog/types";
import { createTestDb } from "@/test/db";
import { warmVideo } from "./warm-video";

afterEach(() => vi.restoreAllMocks());

describe("warmVideo", () => {
  it("warms detail and comments with background priority", async () => {
    const { db, sqlite } = createTestDb();
    const detail = vi.spyOn(catalog, "fetchVideoDetail").mockResolvedValue({
      videoId: "warm0000001",
    } as VideoDetail);
    const comments = vi
      .spyOn(catalog, "fetchVideoComments")
      .mockResolvedValue({
        videoId: "warm0000001",
        comments: [],
        continuation: null,
      });

    expect(
      await warmVideo(db, "warm0000001", { sponsorBlock: false }),
    ).toBe(true);
    expect(detail).toHaveBeenCalledWith(
      { videoId: "warm0000001" },
      { priority: "background" },
    );
    expect(comments).toHaveBeenCalledWith({
      videoId: "warm0000001",
      sortBy: "top",
    });
    sqlite.close();
  });
});
