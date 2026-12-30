import { describe, expect, it } from "vitest";
import {
  classifyDashManifestFailure,
  classifyManifestDenial,
} from "@/lib/playback-denial";

const dashManifestError = (status: number | undefined, body: unknown) => ({
  code: 25,
  message:
    "http://localhost/media/v/SyntheticA1/manifest.mpd?exp=1&sig=secret is not available",
  data: {
    request: { type: "MPD" },
    response: { status, data: body },
  },
});

describe("classifyManifestDenial", () => {
  it("classifies a structured gateway bot-check refusal as blocked", () => {
    expect(
      classifyManifestDenial(
        403,
        JSON.stringify({ error: "bot-check", reason: "not a bot" }),
      ),
    ).toBe("blocked");
    expect(classifyManifestDenial(403, { error: "unplayable" })).toBe(
      "blocked",
    );
  });

  it("classifies any 429 response as rate-limited", () => {
    expect(classifyManifestDenial(429, "Too Many Requests")).toBe(
      "rate-limited",
    );
    expect(classifyManifestDenial(429, undefined)).toBe("rate-limited");
  });

  it("does not classify a bare bad-signature 403 or other failures", () => {
    expect(classifyManifestDenial(403, "bad signature")).toBeNull();
    expect(classifyManifestDenial(403, "")).toBeNull();
    expect(classifyManifestDenial(403, "{not-json")).toBeNull();
    expect(
      classifyManifestDenial(403, JSON.stringify({ error: "unknown" })),
    ).toBeNull();
    expect(
      classifyManifestDenial(403, JSON.stringify({ error: "login-required" })),
    ).toBeNull();
    expect(
      classifyManifestDenial(403, JSON.stringify({ reason: "bot-check" })),
    ).toBeNull();
    expect(
      classifyManifestDenial(503, JSON.stringify({ error: "bot-check" })),
    ).toBeNull();
    expect(classifyManifestDenial(200, "<MPD></MPD>")).toBeNull();
    expect(classifyManifestDenial(undefined, undefined)).toBeNull();
  });
});

describe("classifyDashManifestFailure", () => {
  it("reads status and structured body from the dash.js fatal payload", () => {
    expect(
      classifyDashManifestFailure(
        dashManifestError(
          403,
          JSON.stringify({ error: "bot-check", reason: "not a bot" }),
        ),
      ),
    ).toBe("blocked");
    expect(
      classifyDashManifestFailure(dashManifestError(429, "slow down")),
    ).toBe("rate-limited");
  });

  it("keeps plain 403 bad-signature and non-manifest failures generic", () => {
    expect(
      classifyDashManifestFailure(dashManifestError(403, "bad signature")),
    ).toBeNull();
    expect(
      classifyDashManifestFailure({
        ...dashManifestError(403, JSON.stringify({ error: "bot-check" })),
        code: 27,
        data: {
          request: { type: "MediaSegment" },
          response: {
            status: 403,
            data: JSON.stringify({ error: "bot-check" }),
          },
        },
      }),
    ).toBeNull();
    expect(classifyDashManifestFailure({ code: 27, data: null })).toBeNull();
    expect(classifyDashManifestFailure("download")).toBeNull();
    expect(classifyDashManifestFailure(null)).toBeNull();
  });
});
