import { describe, expect, it } from "vitest";
import {
  createFeedRotation,
  inViewOrder,
  MAX_STRONG,
  rotateStream,
  SHOWN_TTL_MS,
  STRONG_SCORE,
} from "./feed-rotation";

const videos = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ videoId: `v${i}` }));
const ids = (list: { videoId: string }[]) => list.map((v) => v.videoId);

describe("rotateStream", () => {
  it("keeps the ranking when nothing was shown", () => {
    expect(ids(rotateStream(videos(5), () => 0))).toEqual(ids(videos(5)));
  });

  it("puts every unshown video before the shown ones, then by rank", () => {
    const stream = videos(100);
    const shown = (id: string) => (id === "v0" ? 2 : id === "v1" ? 1 : 0);
    const rotated = ids(rotateStream(stream, shown));
    expect(rotated[0]).toBe("v2");
    expect(rotated.slice(-2)).toEqual(["v1", "v0"]);
  });
});

describe("rotateStream with strong picks", () => {
  const scored = (strong: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      videoId: `v${i}`,
      recoScore: i < strong ? STRONG_SCORE + 0.1 : STRONG_SCORE - 0.2,
    }));

  it("keeps strong picks in place while the shown weak ones make way", () => {
    const stream = scored(3, 80);
    const rotated = ids(rotateStream(stream, () => 1));
    expect(rotated.slice(0, 3)).toEqual(["v0", "v1", "v2"]);
    // Every weak video was shown once, so they keep their order behind.
    expect(rotated[3]).toBe("v3");
    const fresh = ids(
      rotateStream(stream, (id) =>
        ["v0", "v1", "v2", "v3"].includes(id) ? 1 : 0,
      ),
    );
    expect(fresh.slice(0, 4)).toEqual(["v0", "v1", "v2", "v4"]);
  });

  it("holds at most MAX_STRONG strong picks", () => {
    const stream = scored(MAX_STRONG + 3, 120);
    const rotated = ids(rotateStream(stream, () => 1));
    expect(rotated.slice(0, MAX_STRONG)).toEqual(
      ids(stream.slice(0, MAX_STRONG)),
    );
    // The strong picks past the cap rotate like the rest.
    const capped = ids(
      rotateStream(stream, (id) => (id === `v${MAX_STRONG}` ? 1 : 0)),
    );
    expect(capped[MAX_STRONG]).toBe(`v${MAX_STRONG + 1}`);
  });

  it("rotates rows with no score (the trending tail)", () => {
    const stream = videos(65);
    expect(ids(rotateStream(stream, (id) => (id === "v0" ? 1 : 0)))[0]).toBe(
      "v1",
    );
  });
});

describe("shownShare", () => {
  it("counts only the rotating picks shown in earlier views", () => {
    const rotation = createFeedRotation(() => 1_000);
    const stream = [
      ...Array.from({ length: 2 }, (_, i) => ({
        videoId: `s${i}`,
        recoScore: STRONG_SCORE + 0.1,
      })),
      ...videos(10),
    ];
    expect(rotation.isNewView(1, "view-1")).toBe(true);
    rotation.order(1, "view-1", stream);
    expect(rotation.isNewView(1, "view-1")).toBe(false);
    rotation.markShown(1, "view-1", ["s0", "s1", "v0", "v1", "v2", "v3", "v4"]);
    expect(rotation.shownShare(1, stream)).toBe(0.5);
  });
});

describe("inViewOrder", () => {
  it("keeps the view's order, drops removed videos, appends new ones", () => {
    const stream = [{ videoId: "c" }, { videoId: "a" }, { videoId: "d" }];
    expect(ids(inViewOrder(stream, ["a", "b", "c"]))).toEqual(["a", "c", "d"]);
  });
});

describe("createFeedRotation", () => {
  it("brings unseen videos to the top on a new view", () => {
    const rotation = createFeedRotation(() => 1_000);
    const stream = videos(100);
    const first = rotation.order(1, "view-1", stream).slice(0, 24);
    rotation.markShown(1, "view-1", ids(first));
    const second = rotation.order(1, "view-2", stream).slice(0, 24);
    expect(ids(second)).toEqual(ids(stream.slice(24, 48)));
  });

  it("keeps one view's order across refetches and pages", () => {
    const rotation = createFeedRotation(() => 1_000);
    const stream = videos(100);
    const page1 = rotation.order(1, "view-1", stream).slice(0, 24);
    rotation.markShown(1, "view-1", ids(page1));
    // A refetch of the same view (after a like, on refocus) does not reshuffle
    // and does not count the videos as shown again.
    expect(ids(rotation.order(1, "view-1", stream).slice(0, 24))).toEqual(
      ids(page1),
    );
    rotation.markShown(1, "view-1", ids(page1));
    // Counted once, not twice: in a later view where v24 was shown once too,
    // v0 still ranks ahead of it.
    const view2 = rotation.order(1, "view-2", stream);
    rotation.markShown(1, "view-2", ["v24"]);
    const next = ids(rotation.order(1, "view-3", stream));
    expect(next.indexOf("v0")).toBeLessThan(next.indexOf("v24"));
    expect(ids(view2).slice(0, 24)).toEqual(ids(stream.slice(24, 48)));
  });

  it("forgets showings after SHOWN_TTL_MS", () => {
    let t = 0;
    const rotation = createFeedRotation(() => t);
    const stream = videos(40);
    rotation.order(1, "view-1", stream);
    rotation.markShown(1, "view-1", ["v0"]);
    t = SHOWN_TTL_MS + 1;
    expect(ids(rotation.order(1, "view-2", stream))[0]).toBe("v0");
  });

  it("keeps users apart", () => {
    const rotation = createFeedRotation(() => 1_000);
    const stream = videos(40);
    rotation.order(1, "view-1", stream);
    rotation.markShown(1, "view-1", ["v0"]);
    expect(ids(rotation.order(2, "view-1", stream))[0]).toBe("v0");
  });
});
