import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("VideoCardThumbnailInteractive hover", () => {
  it("does not prefetch the watch route on hover", () => {
    const source = readFileSync(
      new URL("./video-card-thumbnail-interactive.tsx", import.meta.url),
      "utf8",
    );
    // Hovering a card must not render the watch RSC / spend a detail fetch;
    // the cache-only preview query is the only hover request.
    expect(source).not.toMatch(/router\.prefetch\s*\(/);
  });
});
