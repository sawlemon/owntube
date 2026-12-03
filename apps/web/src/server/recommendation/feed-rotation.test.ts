import { describe, expect, it } from "vitest";
import {
  createFeedRotation,
  inViewOrder,
  rotateStream,
  SHOWN_TTL_MS,
  SLOTS_PER_SHOWING,
} from "./feed-rotation";

const videos = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ videoId: `v${i}` }));
const ids = (list: { videoId: string }[]) => list.map((v) => v.videoId);

describe("rotateStream", () => {
  it("keeps the ranking when nothing was shown", () => {
    expect(ids(rotateStream(videos(5), () => 0))).toEqual(ids(videos(5)));
  });

  it("sinks a shown video by SLOTS_PER_SHOWING places per showing", () => {
    const stream = videos(SLOTS_PER_SHOWING + 5);
    const rotated = ids(rotateStream(stream, (id) => (id === "v0" ? 1 : 0)));
    expect(rotated[0]).toBe("v1");
    // Its key ties with the unshown video at that index, which goes first.
    expect(rotated.indexOf("v0")).toBe(SLOTS_PER_SHOWING);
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
    // Counted once: v0's key is 0 + 60, behind the unshown v24…v60 (37 videos).
    // Counted twice it would be 120, behind every unshown video.
    const next = rotation.order(1, "view-2", stream);
    expect(next.findIndex((v) => v.videoId === "v0")).toBe(
      SLOTS_PER_SHOWING - 24 + 1,
    );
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
