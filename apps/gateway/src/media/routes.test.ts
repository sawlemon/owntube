import type { Unplayable } from "@owntube/youtube/playability";
import { beforeEach, describe, expect, it } from "vitest";
import { resetRefusalDiagnostics } from "../refusal-diagnostics.ts";
import { mediaRoutes } from "./routes.ts";
import { type PlaybackSessions, Unavailable } from "./sessions.ts";
import { signPlayback } from "./signing.ts";

const KEY = "k".repeat(32);
const VIDEO = "dQw4w9WgXcQ";
const CANARY = `token=letmein https://example.invalid/x ${VIDEO}`;

function signed(file: string): string {
  const exp = Math.floor(Date.now() / 1000) + 60;
  return `/media/v/${VIDEO}/${file}?exp=${exp}&sig=${signPlayback(KEY, VIDEO, exp)}`;
}

/** A sessions stub whose `create` always refuses with the given answer. */
function refusingSessions(unplayable: Unplayable) {
  return {
    create: async () => {
      throw new Unavailable(unplayable);
    },
  } as unknown as PlaybackSessions;
}

describe("manifest refusal diagnostics", () => {
  beforeEach(() => resetRefusalDiagnostics());

  it("logs one manifest-stage line with the category mapped, and never the reason or the video", async () => {
    const lines: string[] = [];
    const app = mediaRoutes(
      refusingSessions({
        kind: "bot-check",
        reason: `Sign in to confirm you're not a bot ${CANARY}`,
      }),
      KEY,
      (l) => lines.push(l),
    );
    const res = await app.request(signed("manifest.mpd"));
    expect(res.status).toBe(403);
    // The HTTP contract is unchanged: the reason still goes to the caller.
    expect(((await res.json()) as { error: string }).error).toBe("bot-check");
    expect(lines).toEqual([
      JSON.stringify({
        event: "gateway_refusal",
        stage: "manifest",
        category: "bot-check",
        origin: "gateway",
        priority: "interactive",
      }),
    ]);
    expect(lines[0]).not.toContain(CANARY);
    expect(lines[0]).not.toContain(VIDEO);
    expect(lines[0]).not.toContain("not a bot");
  });

  it("maps only evidenced rate-limit wording on the HLS manifest route too", async () => {
    const lines: string[] = [];
    const app = mediaRoutes(
      refusingSessions({
        kind: "unplayable",
        reason: "YouTube rate limited OwnTube (HTTP 429); try again later.",
      }),
      KEY,
      (l) => lines.push(l),
    );
    const res = await app.request(signed("master.m3u8"));
    expect(res.status).toBe(403);
    expect(lines).toEqual([
      JSON.stringify({
        event: "gateway_refusal",
        stage: "manifest",
        category: "rate-limited",
        origin: "gateway",
        priority: "interactive",
      }),
    ]);
  });

  it("logs nothing for video-specific restrictions", async () => {
    const lines: string[] = [];
    const app = mediaRoutes(
      refusingSessions({ kind: "members-only", reason: "Join this channel" }),
      KEY,
      (l) => lines.push(l),
    );
    const res = await app.request(signed("manifest.mpd"));
    expect(res.status).toBe(403);
    expect(lines).toEqual([]);
  });

  it("logs nothing when the signature is rejected (no refusal was returned)", async () => {
    const lines: string[] = [];
    const app = mediaRoutes(
      refusingSessions({ kind: "bot-check", reason: "not a bot" }),
      KEY,
      (l) => lines.push(l),
    );
    expect(
      (await app.request("/media/v/dQw4w9WgXcQ/manifest.mpd")).status,
    ).toBe(403);
    expect(lines).toEqual([]);
  });
});
