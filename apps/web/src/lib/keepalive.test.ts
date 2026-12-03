import { describe, expect, it } from "vitest";
import { KEEPALIVE_BODY_LIMIT, keepaliveFits } from "./keepalive";

describe("keepaliveFits", () => {
  it("keeps small mutation pings alive", () => {
    expect(keepaliveFits(undefined)).toBe(true);
    expect(keepaliveFits('{"0":{"json":{"videoId":"abc"}}}')).toBe(true);
  });

  it("drops keepalive for bodies over the limit, such as a Takeout import", () => {
    expect(keepaliveFits("x".repeat(KEEPALIVE_BODY_LIMIT + 1))).toBe(false);
  });

  it("counts bytes, not characters", () => {
    // 3 bytes per character in UTF-8.
    expect(keepaliveFits("€".repeat(KEEPALIVE_BODY_LIMIT / 2))).toBe(false);
  });

  it("drops keepalive for bodies it cannot measure", () => {
    expect(keepaliveFits(new Blob(["x"]))).toBe(false);
  });
});
