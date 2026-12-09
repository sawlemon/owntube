import { describe, expect, it } from "vitest";
import { watchUpNext } from "@/lib/watch-up-next";

describe("watchUpNext", () => {
  it("uses the first visible related suggestion", () => {
    expect(
      watchUpNext([
        { videoId: "related-one", title: "Related one" },
        { videoId: "related-two", title: "Related two" },
      ]),
    ).toEqual({ href: "/watch?v=related-one", title: "Related one" });
  });

  it("disables autoplay when no suggestion is available", () => {
    expect(watchUpNext([])).toBeNull();
  });
});
