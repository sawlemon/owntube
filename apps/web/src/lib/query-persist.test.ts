import { describe, expect, it } from "vitest";
import { shouldPersistQuery } from "./query-persist";

const ok = { status: "success", data: { a: 1 } };

describe("shouldPersistQuery", () => {
  it("persists resolved queries", () => {
    expect(
      shouldPersistQuery({
        queryKey: [["subscriptions", "list"], { type: "query" }],
        state: ok,
      }),
    ).toBe(true);
  });

  it("skips pending, errored and empty queries", () => {
    const queryKey = [["subscriptions", "list"], { type: "query" }];
    expect(
      shouldPersistQuery({
        queryKey,
        state: { status: "pending", data: undefined },
      }),
    ).toBe(false);
    expect(
      shouldPersistQuery({ queryKey, state: { status: "error", data: 1 } }),
    ).toBe(false);
    expect(
      shouldPersistQuery({
        queryKey,
        state: { status: "success", data: undefined },
      }),
    ).toBe(false);
  });

  it("never persists the insights queries, whatever the input", () => {
    for (const name of ["insights", "insightsSummary"]) {
      expect(
        shouldPersistQuery({
          queryKey: [
            ["playSessions", name],
            { input: { range: "all" }, type: "query" },
          ],
          state: ok,
        }),
      ).toBe(false);
    }
  });

  it("keeps other playSessions queries and non-tRPC keys", () => {
    expect(
      shouldPersistQuery({
        queryKey: [["playSessions", "recent"], { type: "query" }],
        state: ok,
      }),
    ).toBe(true);
    expect(shouldPersistQuery({ queryKey: ["custom"], state: ok })).toBe(true);
  });
});
