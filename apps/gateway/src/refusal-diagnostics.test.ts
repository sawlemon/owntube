import { beforeEach, describe, expect, it } from "vitest";
import {
  logRefusal,
  refusalCategory,
  resetRefusalDiagnostics,
} from "./refusal-diagnostics.ts";

// Canaries that must never appear in an emitted line.
const CANARY =
  "CANARYVID99 https://example.invalid/watch?v=secret token=letmein /home/someuser";

function sink() {
  const lines: string[] = [];
  return { lines, logger: (line: string) => lines.push(line) };
}

describe("logRefusal", () => {
  beforeEach(() => resetRefusalDiagnostics());

  it("emits one allowlisted structured line per refusal kind", () => {
    const { lines, logger } = sink();
    logRefusal(logger, {
      stage: "detail",
      kind: "bot-check",
      reason: `Sign in to confirm you're not a bot ${CANARY}`,
      priority: "interactive",
    });
    logRefusal(logger, {
      stage: "manifest",
      kind: "unplayable",
      reason: "needs a PO token",
      priority: "background",
    });
    expect(lines).toEqual([
      JSON.stringify({
        event: "gateway_refusal",
        stage: "detail",
        category: "bot-check",
        origin: "gateway",
        priority: "interactive",
      }),
      JSON.stringify({
        event: "gateway_refusal",
        stage: "manifest",
        category: "unplayable",
        origin: "gateway",
        priority: "background",
      }),
    ]);
    for (const line of lines) expect(line).not.toContain(CANARY);
  });

  it("maps only evidenced rate-limit wording to rate-limited, without printing it", () => {
    const { lines, logger } = sink();
    logRefusal(logger, {
      stage: "detail",
      kind: "unplayable",
      reason: `YouTube rate limited OwnTube (HTTP 429); try again later. ${CANARY}`,
      priority: "interactive",
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"category":"rate-limited"');
    expect(lines[0]).not.toContain(CANARY);
    expect(lines[0]).not.toContain("429");
  });

  it("keeps a bare try again later in the generic unplayable category", () => {
    const { lines, logger } = sink();
    logRefusal(logger, {
      stage: "detail",
      kind: "unplayable",
      reason: "This content isn't available, try again later.",
      priority: "interactive",
    });
    expect(lines[0]).toContain('"category":"unplayable"');
  });

  it("never logs video-specific restrictions", () => {
    const { lines, logger } = sink();
    for (const kind of [
      "age-restricted",
      "members-only",
      "upcoming",
      "unavailable",
    ]) {
      logRefusal(logger, {
        stage: "manifest",
        kind,
        reason: "a verdict on the video",
        priority: "interactive",
      });
    }
    expect(lines).toEqual([]);
  });

  it("marks answers synthesized during the gateway's refusal cooldown", () => {
    const { lines, logger } = sink();
    logRefusal(logger, {
      stage: "detail",
      kind: "bot-check",
      reason: "not a bot",
      priority: "background",
      cooldown: true,
    });
    expect(lines[0]).toContain('"origin":"cooldown"');
  });

  it("rate-limits duplicate lines but always emits the first", () => {
    const { lines, logger } = sink();
    const input = {
      stage: "detail",
      kind: "bot-check",
      reason: "not a bot",
      priority: "interactive",
    } as const;
    logRefusal(logger, input, 0);
    logRefusal(logger, input, 1_000);
    logRefusal(logger, input, 59_999);
    expect(lines).toHaveLength(1);
    // A different category is a different event, emitted at once.
    logRefusal(logger, { ...input, reason: "try again later" }, 2_000);
    expect(lines).toHaveLength(1);
    logRefusal(
      logger,
      {
        ...input,
        kind: "unplayable",
        reason: "YouTube rate limited OwnTube (HTTP 429); try again later.",
      },
      2_000,
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"category":"rate-limited"');
    // After the window the same event emits again.
    logRefusal(logger, input, 60_000);
    expect(lines).toHaveLength(3);
  });
});

describe("refusalCategory", () => {
  it("maps kinds onto the allowlist and nothing else", () => {
    expect(refusalCategory("bot-check", "x")).toBe("bot-check");
    expect(refusalCategory("login-required", "x")).toBe("bot-check");
    expect(refusalCategory("unplayable", "try again later")).toBe("unplayable");
    expect(refusalCategory("unplayable", "rate limited")).toBe("rate-limited");
    expect(refusalCategory("unplayable", "too many requests")).toBe(
      "rate-limited",
    );
    expect(refusalCategory("unplayable", "HTTP 429")).toBe("rate-limited");
    expect(refusalCategory("unplayable", "needs a PO token")).toBe(
      "unplayable",
    );
    expect(refusalCategory("unplayable")).toBe("unplayable");
    expect(refusalCategory("age-restricted", "try again later")).toBe(
      "unknown",
    );
  });
});
