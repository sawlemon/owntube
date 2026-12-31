import { describe, expect, it } from "vitest";
import {
  classifyDashManifestFailure,
  classifyHlsManifestFailure,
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
    // The generic kind without refusal evidence is terminal but neutral.
    expect(classifyManifestDenial(403, { error: "unplayable" })).toBe(
      "unplayable",
    );
    expect(
      classifyManifestDenial(403, {
        error: "unplayable",
        reason: "This content isn't available, try again later.",
      }),
    ).toBe("unplayable");
    expect(
      classifyManifestDenial(403, {
        error: "unplayable",
        reason: "It was blocked due to the claimed content by Believe Music.",
      }),
    ).toBe("unplayable");
    // Only an evidenced rate-limit reason upgrades the generic kind.
    expect(
      classifyManifestDenial(403, {
        error: "unplayable",
        reason: "YouTube rate limited OwnTube (HTTP 429); try again later.",
      }),
    ).toBe("rate-limited");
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

// hls.js 1.6.16 fatal manifest payload: `response.code` is the HTTP status,
// the XHR in `networkDetails` carries the body in `responseText`.
const MANIFEST_LOAD_ERROR = "manifestLoadError";
const classifyHls = (error: unknown) =>
  classifyHlsManifestFailure(error, MANIFEST_LOAD_ERROR);

const hlsManifestError = (
  status: number | undefined,
  body: string | undefined,
) => ({
  type: "networkError",
  details: "manifestLoadError",
  fatal: true,
  response: {
    url: "http://localhost/media/v/SyntheticA1/master.m3u8?exp=1&sig=secret",
    data: undefined,
    code: status,
  },
  networkDetails: { responseText: body },
});

describe("classifyHlsManifestFailure", () => {
  it("reads status and XHR body from the hls.js fatal payload", () => {
    expect(
      classifyHls(
        hlsManifestError(
          403,
          JSON.stringify({ error: "bot-check", reason: "not a bot" }),
        ),
      ),
    ).toBe("blocked");
    expect(classifyHls(hlsManifestError(403, '{"error":"unplayable"}'))).toBe(
      "unplayable",
    );
    expect(
      classifyHls(
        hlsManifestError(
          403,
          JSON.stringify({
            error: "unplayable",
            reason: "YouTube rate limited OwnTube (HTTP 429); try again later.",
          }),
        ),
      ),
    ).toBe("rate-limited");
    expect(classifyHls(hlsManifestError(429, "Too Many Requests"))).toBe(
      "rate-limited",
    );
  });

  it("prefers a structured response.data body when present", () => {
    expect(
      classifyHls({
        ...hlsManifestError(403, undefined),
        response: {
          url: "http://localhost/media/v/SyntheticA1/master.m3u8",
          code: 403,
          data: { error: "unplayable" },
        },
      }),
    ).toBe("unplayable");
  });

  it("keeps plain 403 bad-signature and non-manifest failures generic", () => {
    expect(classifyHls(hlsManifestError(403, "bad signature"))).toBeNull();
    expect(classifyHls(hlsManifestError(403, ""))).toBeNull();
    expect(classifyHls(hlsManifestError(403, undefined))).toBeNull();
    // Native HLS and other engines expose no status/body to guess from.
    expect(
      classifyHls({
        details: "manifestLoadError",
        fatal: true,
        networkDetails: null,
      }),
    ).toBeNull();
    expect(
      classifyHls({
        ...hlsManifestError(403, JSON.stringify({ error: "bot-check" })),
        details: "manifestParsingError",
      }),
    ).toBeNull();
    expect(
      classifyHls({
        ...hlsManifestError(429, "slow down"),
        details: "fragLoadError",
      }),
    ).toBeNull();
    expect(classifyHls(null)).toBeNull();
    expect(classifyHls("manifestLoadError")).toBeNull();
  });
});
