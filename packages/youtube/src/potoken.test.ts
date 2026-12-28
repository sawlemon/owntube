import { beforeEach, describe, expect, it } from "vitest";
import { metricsSnapshot, resetMetrics } from "./metrics.ts";
import {
  fetchShortIntegrityToken,
  homeChallenge,
  homeConfig,
  unescapeJsString,
} from "./potoken.ts";

// The shape of youtube.com's home page (2026-12-02): ytcfg.set({...}) and a
// ytAtN call whose 'R' is JSON in a single-quoted JS string with \x escapes.
const challenge = {
  responseContext: {},
  bgChallenge: {
    interpreterUrl: {
      privateDoNotAccessOrElseTrustedResourceUrlWrappedValue:
        "//www.google.com/js/th/abc.js",
    },
    program: "PROGRAM",
    globalName: "trayride",
  },
};
const escaped = JSON.stringify(challenge)
  .replace(/[{}"[\]]/g, (c) => `\\x${c.charCodeAt(0).toString(16)}`)
  .replace(/\//g, "\\/");
const html = `<script>ytcfg.set({"VISITOR_DATA":"Cgt","INNERTUBE_CLIENT_VERSION":"2.20261130.09.00"});</script>
<script>(function(){window.ytAtN({'R': '${escaped}','T': 'AZd7'});})();</script>`;

describe("home page parsing", () => {
  it("reads ytcfg", () => {
    expect(homeConfig(html)).toEqual({
      VISITOR_DATA: "Cgt",
      INNERTUBE_CLIENT_VERSION: "2.20261130.09.00",
    });
  });

  it("reads the BotGuard challenge out of its escaped JS string", () => {
    expect(homeChallenge(html)).toEqual({
      interpreterUrl: "//www.google.com/js/th/abc.js",
      program: "PROGRAM",
      globalName: "trayride",
    });
  });

  it("fails clearly when the page has no challenge (a consent page)", () => {
    expect(() => homeChallenge("<html></html>")).toThrow(/no BotGuard/);
  });

  it("unescapes JS string escapes", () => {
    expect(unescapeJsString("\\x7b\\u0041\\/\\'\\n\\\\")).toBe("{A/'\n\\");
  });
});

describe("fetchShortIntegrityToken", () => {
  beforeEach(() => resetMetrics());

  const token = (bytes: number) => Buffer.alloc(bytes, 7).toString("base64url");

  function generateItFetch(tokens: string[]) {
    let calls = 0;
    const fetch: typeof globalThis.fetch = async () => {
      const value = tokens[Math.min(calls, tokens.length - 1)];
      calls++;
      return new Response(JSON.stringify([value, 3600]), {
        headers: { "content-type": "application/json" },
      });
    };
    return { fetch, calls: () => calls };
  }

  it("returns the shorter token as soon as both sizes appear", async () => {
    const long = token(300);
    const short = token(200);
    const { fetch, calls } = generateItFetch([long, short]);
    const result = await fetchShortIntegrityToken(fetch, "UA", "BG");
    expect(result.integrityToken).toBe(short);
    expect(result.estimatedTtlSecs).toBe(3600);
    expect(calls()).toBe(2);
    expect(metricsSnapshot().generateItAsks).toBe(2);
  });

  it("keeps the first token when it is the shorter one", async () => {
    const short = token(180);
    const { fetch, calls } = generateItFetch([short, token(280)]);
    expect(
      (await fetchShortIntegrityToken(fetch, "UA", "BG")).integrityToken,
    ).toBe(short);
    expect(calls()).toBe(2);
  });

  it("caps GenerateIT at three asks when every answer has the same size", async () => {
    const same = token(220);
    const { fetch, calls } = generateItFetch([same, same, same, same]);
    expect(
      (await fetchShortIntegrityToken(fetch, "UA", "BG")).integrityToken,
    ).toBe(same);
    expect(calls()).toBe(3);
    expect(metricsSnapshot().generateItAsks).toBe(3);
  });
});
