import { beforeEach, describe, expect, it } from "vitest";
import { Player } from "youtubei.js";
import type { Egress } from "./egress.ts";
import { metricsSnapshot, resetMetrics } from "./metrics.ts";
import type { PoTokenProvider } from "./potoken.ts";
import { SessionPool } from "./session.ts";
import { YouTube, type YouTubeOptions } from "./youtube.ts";

interface HttpReply {
  __http: { status: number; headers?: Record<string, string> };
  body?: unknown;
}

function isHttpReply(value: unknown): value is HttpReply {
  return typeof value === "object" && value !== null && "__http" in value;
}

/** A YouTube whose /player answers per client, from a table. */
function youtube(
  answers: Record<string, unknown>,
  options: YouTubeOptions = {},
) {
  const asked: string[] = [];
  let visitor = 0;
  const poTokens: Record<string, string | undefined> = {};
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as {
      context: { client: { clientName: string } };
      serviceIntegrityDimensions?: { poToken?: string };
    };
    const client = body.context.client.clientName;
    asked.push(client);
    poTokens[client] = body.serviceIntegrityDimensions?.poToken;
    const configured = answers[client];
    const answer = Array.isArray(configured) ? configured.shift() : configured;
    if (isHttpReply(answer))
      return new Response(JSON.stringify(answer.body ?? {}), {
        status: answer.__http.status,
        headers: answer.__http.headers,
      });
    return new Response(
      JSON.stringify(answer ?? { playabilityStatus: { status: "ERROR" } }),
    );
  };
  const egress: Egress = { fetch: () => fetch, close: async () => {} };
  const pool = new SessionPool({
    egress,
    createVisitorData: async () => `VD${++visitor}`,
    loadPlayer: async () => new Player("p", 1),
  });
  return {
    // validateIdentity defaults to false (see YouTubeOptions).
    yt: new YouTube(pool, { paceMs: 0, ...options }),
    asked,
    poTokens,
    visitors: () => visitor,
  };
}

const ok = {
  playabilityStatus: { status: "OK" },
  streamingData: { adaptiveFormats: [] },
};

describe("YouTube.playable", () => {
  it("asks WEB when VISIONOS says a video is not available", async () => {
    const { yt, asked } = youtube({
      VISIONOS: {
        playabilityStatus: {
          status: "UNPLAYABLE",
          reason: "This video is not available",
        },
      },
      WEB: ok,
    });
    const result = await yt.playable("ElMphbjQTf0");
    expect(result.unplayable).toBeNull();
    expect(result.identity.name).toBe("WEB");
    expect(asked).toEqual(["VISIONOS", "WEB"]);
  });

  it("does not try another client for members-only answers", async () => {
    const { yt, asked } = youtube({
      VISIONOS: {
        playabilityStatus: {
          status: "UNPLAYABLE",
          reason: "Join this channel to get access to members-only content",
        },
      },
      WEB: ok,
    });
    expect((await yt.playable("qiLUvCt3k6g")).unplayable?.kind).toBe(
      "members-only",
    );
    expect(asked).toEqual(["VISIONOS"]);
  });

  it("falls back to WEB for a VISIONOS bot check when PO tokens exist", async () => {
    const { yt, asked } = youtube(
      {
        VISIONOS: {
          playabilityStatus: {
            status: "LOGIN_REQUIRED",
            reason: "Sign in to confirm you're not a bot",
          },
        },
        WEB: ok,
      },
      {
        poTokens: {
          mintVisitor: async (binding) => `po-${binding}`,
          mintContent: async (binding) => `po-${binding}`,
          close: async () => {},
        },
      },
    );
    const result = await yt.playable("botcheck111");
    expect(result.unplayable).toBeNull();
    expect(result.identity.name).toBe("WEB");
    expect(asked).toEqual(["VISIONOS", "WEB"]);
  });

  it("keeps VISIONOS's answer when WEB cannot play it either", async () => {
    const { yt } = youtube({
      VISIONOS: {
        playabilityStatus: {
          status: "UNPLAYABLE",
          reason: "This video is not available",
        },
      },
      WEB: {
        playabilityStatus: { status: "ERROR", reason: "Video unavailable" },
      },
    });
    const result = await yt.playable("xxxxxxxxxxx");
    expect(result.identity.name).toBe("VISIONOS");
    expect(result.unplayable?.kind).toBe("unplayable");
  });

  it("says WEB's bot check when WEB was the one that could play it", async () => {
    const { yt } = youtube({
      VISIONOS: {
        playabilityStatus: {
          status: "UNPLAYABLE",
          reason: "This video is not available",
        },
      },
      WEB: {
        playabilityStatus: {
          status: "LOGIN_REQUIRED",
          reason: "Sign in to confirm you're not a bot",
        },
      },
    });
    const result = await yt.playable("KSzKwXPb82c");
    expect(result.identity.name).toBe("WEB");
    expect(result.unplayable?.kind).toBe("bot-check");
  });

  it("does not retry an explicit bot check on another identity", async () => {
    const { yt, asked, visitors } = youtube({
      VISIONOS: [
        {
          playabilityStatus: {
            status: "LOGIN_REQUIRED",
            reason: "Sign in to confirm you're not a bot",
          },
        },
        ok,
      ],
    });

    const result = await yt.playable("xxxxxxxxxxx");

    expect(result.unplayable?.kind).toBe("bot-check");
    expect(asked).toEqual(["VISIONOS"]);
    expect(visitors()).toBe(1);
  });

  it("does not retry a login-required refusal on another identity", async () => {
    const { yt, asked, visitors } = youtube({
      VISIONOS: [
        {
          playabilityStatus: {
            status: "LOGIN_REQUIRED",
            reason: "Sign in to continue",
          },
        },
        ok,
      ],
    });

    const result = await yt.playable("xxxxxxxxxxx");

    expect(result.unplayable?.kind).toBe("login-required");
    expect(asked).toEqual(["VISIONOS"]);
    expect(visitors()).toBe(1);
  });

  it("validates at most one identity before asking", async () => {
    const held = {
      playabilityStatus: {
        status: "LOGIN_REQUIRED",
        reason: "Sign in to confirm you're not a bot",
      },
    };
    const { yt, asked, visitors } = youtube(
      { VISIONOS: [held, ok, ok, ok] },
      { validateIdentity: true },
    );

    const result = await yt.playable("valid111111");

    // Validation on VD1 (held, discarded), then the ask on VD2: no third probe.
    expect(result.unplayable).toBeNull();
    expect(asked).toEqual(["VISIONOS", "VISIONOS"]);
    expect(visitors()).toBe(2);

    // The validated identity is reused: the next ask validates nothing.
    await yt.playable("valid222222");
    expect(asked).toHaveLength(3);
    expect(visitors()).toBe(2);
  });

  it("returns a bot check after one ask", async () => {
    const { yt, asked, visitors } = youtube({
      VISIONOS: {
        playabilityStatus: {
          status: "LOGIN_REQUIRED",
          reason: "Sign in to confirm you're not a bot",
        },
      },
    });

    expect((await yt.playable("xxxxxxxxxxx")).unplayable?.kind).toBe(
      "bot-check",
    );
    expect(asked).toEqual(["VISIONOS"]);
    expect(visitors()).toBe(1);
  });

  it("sends WEB a visitor-bound PO token for the player request", async () => {
    const minted: string[] = [];
    const provider: PoTokenProvider = {
      mintVisitor: async (binding) => {
        minted.push(`visitor:${binding}`);
        return `po-${binding}`;
      },
      mintContent: async (binding) => {
        minted.push(`content:${binding}`);
        return `po-${binding}`;
      },
      close: async () => {},
    };
    const { yt, poTokens } = youtube(
      {
        VISIONOS: {
          playabilityStatus: {
            status: "ERROR",
            reason: "This content isn't available, try again later.",
          },
        },
        WEB: ok,
      },
      { poTokens: provider },
    );
    const result = await yt.playable("jNQXAC9IVRw");
    expect(result.identity.name).toBe("WEB");
    expect(minted).toEqual(["visitor:VD1"]);
    expect(poTokens).toEqual({ VISIONOS: undefined, WEB: "po-VD1" });
  });

  it("still asks WEB, without a token, when minting fails", async () => {
    resetMetrics();
    const lines: string[] = [];
    const { yt, asked, poTokens } = youtube(
      {
        VISIONOS: {
          playabilityStatus: {
            status: "UNPLAYABLE",
            reason: "This video is not available",
          },
        },
        WEB: ok,
      },
      {
        poTokens: {
          mintVisitor: async () => {
            throw new Error("no browser");
          },
          mintContent: async () => {
            throw new Error("no browser");
          },
          close: async () => {},
        },
        log: (line) => lines.push(line),
      },
    );
    expect((await yt.playable("ElMphbjQTf0")).unplayable).toBeNull();
    expect(asked).toEqual(["VISIONOS", "WEB"]);
    expect(poTokens.WEB).toBeUndefined();
    expect(lines).toEqual(["po token for ElMphbjQTf0 failed: no browser"]);
    expect(metricsSnapshot().poTokenFailures).toBe(1);
  });
});

describe("YouTube.playable sharing", () => {
  const botCheck = {
    playabilityStatus: {
      status: "LOGIN_REQUIRED",
      reason: "Sign in to confirm you're not a bot",
    },
  };

  it("hands out one answer per video to concurrent and later callers", async () => {
    let now = 0;
    const { yt, asked } = youtube({ VISIONOS: ok }, { now: () => now });
    const [a, b] = await Promise.all([
      yt.playable("aaaaaaaaaaa"),
      yt.playable("aaaaaaaaaaa"),
    ]);
    expect(a).toBe(b);
    now = 9 * 60_000;
    expect(await yt.playable("aaaaaaaaaaa")).toBe(a);
    expect(asked).toEqual(["VISIONOS"]);
    now = 11 * 60_000;
    await yt.playable("aaaaaaaaaaa");
    expect(asked).toEqual(["VISIONOS", "VISIONOS"]);
  });

  it("asks again when told to, for new stream URLs, but not twice in a row", async () => {
    let now = 0;
    const { yt, asked } = youtube({ VISIONOS: ok }, { now: () => now });
    await yt.playable("aaaaaaaaaaa");
    // The kept played answer is still reusable: a forced re-ask serves it
    // without asking again (revoked-URL refreshes ask only when needed).
    await yt.playable("aaaaaaaaaaa", { fresh: true });
    expect(asked).toEqual(["VISIONOS"]);
    // Past the reuse window, the first forced ask runs; a second inside
    // the cooldown serves the kept answer.
    now = 11 * 60_000;
    await yt.playable("aaaaaaaaaaa", { fresh: true });
    now = 11 * 60_000 + 10_000;
    await yt.playable("aaaaaaaaaaa", { reloadToken: "t" });
    expect(asked).toEqual(["VISIONOS", "VISIONOS"]);
    // After the cooldown (from the last forced ask) and past reuse again,
    // a forced ask runs again.
    now = 21 * 60_001;
    await yt.playable("aaaaaaaaaaa", { fresh: true });
    expect(asked).toEqual(["VISIONOS", "VISIONOS", "VISIONOS"]);
  });

  it("runs an interactive ask ahead of a queued background ask", async () => {
    const order: string[] = [];
    let visitor = 0;
    let releaseBackground: (() => void) | undefined;
    let notifyBackgroundStarted: (() => void) | undefined;
    const bgStarted = new Promise<void>((resolve) => {
      notifyBackgroundStarted = resolve;
    });
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      const isBackground = JSON.stringify(init?.body ?? "").includes(
        "verylongbackground",
      );
      const id = isBackground ? "background" : "interactive";
      order.push(`${id}:start`);
      if (isBackground) {
        notifyBackgroundStarted?.();
        await new Promise<void>((resolve) => {
          releaseBackground = resolve;
        });
      }
      order.push(`${id}:end`);
      return new Response(JSON.stringify(ok));
    };
    const yt = new YouTube(
      new SessionPool({
        egress: { fetch: () => fetch, close: async () => {} },
        createVisitorData: async () => `VD${++visitor}`,
        loadPlayer: async () => new Player("p", 1),
      }),
      { paceMs: 0, validateIdentity: false },
    );
    const bg = yt.playable("verylongbackground", { priority: "background" });
    // Wait until the background ask is in flight and blocked.
    await bgStarted;
    const fg = yt.playable("interactive11", { priority: "interactive" });
    const fgResult = await fg;
    // The interactive ask finished without waiting for the background one.
    expect(fgResult.unplayable).toBeNull();
    expect(order).toContain("interactive:end");
    expect(order).not.toContain("background:end");
    releaseBackground?.();
    await bg;
  });

  it("keeps a bot-check answer for 60 s instead of re-asking at once", async () => {
    let now = 0;
    const { yt, asked } = youtube({ VISIONOS: botCheck }, { now: () => now });
    // One ask: an explicit bot check is not retried on fresh identities.
    await yt.playable("botcheck111");
    expect(asked).toHaveLength(1);
    now = 30_000;
    await yt.playable("botcheck111");
    expect(asked).toHaveLength(1);
    now = 70_000;
    await yt.playable("botcheck111");
    expect(asked).toHaveLength(2);
  });

  it("spaces upstream player asks by paceMs", async () => {
    const { yt } = youtube({ VISIONOS: ok }, { paceMs: 60 });
    const t0 = Date.now();
    await yt.playable("pace1111111");
    await yt.playable("pace2222222");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(50);
  });

  it("keeps a refusal of the video for 90 s, a live answer for 30 s", async () => {
    let now = 0;
    const { yt, asked } = youtube(
      {
        VISIONOS: {
          playabilityStatus: {
            status: "UNPLAYABLE",
            reason: "Join this channel to get access to members-only content",
          },
        },
      },
      { now: () => now },
    );
    await yt.playable("mmmmmmmmmmm");
    now = 80_000;
    await yt.playable("mmmmmmmmmmm");
    expect(asked).toEqual(["VISIONOS"]);
    now = 100_000;
    await yt.playable("mmmmmmmmmmm");
    expect(asked).toEqual(["VISIONOS", "VISIONOS"]);

    const live = youtube(
      { VISIONOS: { ...ok, videoDetails: { isLive: true } } },
      { now: () => now },
    );
    await live.yt.playable("lllllllllll");
    now += 40_000;
    await live.yt.playable("lllllllllll");
    expect(live.asked).toEqual(["VISIONOS", "VISIONOS"]);
  });

  it("stops asking for a while after bot checks in a row, longer each time", async () => {
    let now = 0;
    const lines: string[] = [];
    const answers: Record<string, unknown> = { VISIONOS: botCheck };
    const { yt, asked } = youtube(answers, {
      now: () => now,
      log: (line) => lines.push(line),
    });
    // Each refusal is one ask now (no automatic identity retries).
    for (const id of ["v1xxxxxxxxx", "v2xxxxxxxxx", "v3xxxxxxxxx"])
      await yt.playable(id);
    expect(asked).toHaveLength(3);
    // Then the wall pauses all asking.
    expect((await yt.playable("v4xxxxxxxxx")).unplayable?.kind).toBe(
      "bot-check",
    );
    expect(asked).toHaveLength(3);
    // After the pause one request pauses again, for twice as long.
    now = 121_000;
    await yt.playable("v5xxxxxxxxx");
    expect(asked).toHaveLength(4);
    now = 121_000 + 239_000;
    await yt.playable("v6xxxxxxxxx");
    expect(asked).toHaveLength(4);
    expect(lines.filter((l) => l.includes("not asking"))).toEqual([
      expect.stringContaining("not asking for 120 s"),
      expect.stringContaining("not asking for 240 s"),
    ]);
    // A played answer ends it (and halves the next pause; see #heard).
    now = 121_000 + 241_000;
    answers.VISIONOS = ok;
    expect((await yt.playable("v7xxxxxxxxx")).unplayable).toBeNull();
    answers.VISIONOS = botCheck;
    await yt.playable("v8xxxxxxxxx");
    expect((await yt.playable("v9xxxxxxxxx")).unplayable?.kind).toBe(
      "bot-check",
    );
    expect(asked).toHaveLength(7);
  });

  it("lets an interactive ask through a background wall", async () => {
    const now = 0;
    const answers: Record<string, unknown> = { VISIONOS: botCheck };
    const { yt, asked } = youtube(answers, { now: () => now });
    for (const id of ["v1xxxxxxxxx", "v2xxxxxxxxx", "v3xxxxxxxxx"])
      await yt.playable(id);
    expect(asked).toHaveLength(3);
    answers.VISIONOS = ok;
    const result = await yt.playable("viewer11111", {
      priority: "interactive",
    });
    expect(result.unplayable).toBeNull();
    expect(asked).toHaveLength(4);
  });

  it("serializes concurrent asks so a burst cannot trip the wall at once", async () => {
    const now = 0;
    const { yt, asked } = youtube({ VISIONOS: botCheck }, { now: () => now });
    const results = await Promise.all([
      yt.playable("burst111111"),
      yt.playable("burst222222"),
      yt.playable("burst333333"),
      yt.playable("burst444444"),
    ]);
    // Three asks trip the wall; the fourth, queued behind them, gets the
    // wall's answer without asking.
    expect(asked).toHaveLength(3);
    expect(results.every((r) => r.unplayable?.kind === "bot-check")).toBe(true);
  });

  it("asks again on a new session when YouTube refuses the session", async () => {
    let sessions = 0;
    const asked: string[] = [];
    const tryLater = {
      playabilityStatus: {
        status: "UNPLAYABLE",
        reason: "This content isn't available, try again later.",
      },
    };
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        context: { client: { clientName: string; visitorData?: string } };
      };
      const { clientName, visitorData } = body.context.client;
      asked.push(`${clientName}@${visitorData}`);
      return new Response(
        JSON.stringify(visitorData === "VD1" ? tryLater : ok),
      );
    };
    const lines: string[] = [];
    const yt = new YouTube(
      new SessionPool({
        egress: { fetch: () => fetch, close: async () => {} },
        createVisitorData: async () => `VD${++sessions}`,
        loadPlayer: async () => new Player("p", 1),
      }),
      { log: (line) => lines.push(line), validateIdentity: false },
    );
    const result = await yt.playable("rrrrrrrrrrr");
    expect(result.unplayable).toBeNull();
    expect(result.session.visitorData).toBe("VD2");
    expect(asked).toEqual(["VISIONOS@VD1", "WEB@VD1", "VISIONOS@VD2"]);
    expect(lines).toEqual([
      expect.stringContaining("asking again on a new session"),
    ]);
  });

  it("does not ask again when YouTube refuses the video", async () => {
    const { yt, asked } = youtube({
      VISIONOS: {
        playabilityStatus: {
          status: "UNPLAYABLE",
          reason: "Join this channel to get access to members-only content",
        },
      },
    });
    await yt.playable("mmmmmmmmmmm");
    expect(asked).toEqual(["VISIONOS"]);
  });
});

describe("YouTube status and server-directed cooldown", () => {
  const botCheck = {
    playabilityStatus: {
      status: "LOGIN_REQUIRED",
      reason: "Sign in to confirm you're not a bot",
    },
  };

  beforeEach(() => resetMetrics());

  it("counts player calls by priority and the last successful play", async () => {
    let now = 1_000;
    const { yt } = youtube({ VISIONOS: ok }, { now: () => now });
    await yt.playable("metric11111", { priority: "background" });
    now = 5_000;
    await yt.playable("metric22222", { priority: "interactive" });
    const snap = metricsSnapshot(now);
    expect(snap.playerCalls).toEqual({
      total: 2,
      interactive: 1,
      background: 1,
    });
    expect(snap.validationDraws).toBe(0);
    expect(snap.lastSuccessfulPlayAt).toBe(5_000);
    expect(snap.refusals).toEqual({ total: 0, botChecks: 0 });
  });

  it("counts validation draws when validation is enabled", async () => {
    const { yt, asked } = youtube(
      { VISIONOS: [ok, ok, ok] },
      { validateIdentity: true },
    );
    await yt.playable("valdraw1111");
    expect(asked).toHaveLength(2);
    const snap = metricsSnapshot();
    expect(snap.validationDraws).toBe(1);
    expect(snap.playerCalls.total).toBe(2);
  });

  it("counts refusals, bot checks and the wall window", async () => {
    const now = 1_000;
    const { yt } = youtube({ VISIONOS: botCheck }, { now: () => now });
    for (const id of ["refuse11111", "refuse22222", "refuse33333"])
      await yt.playable(id);
    const snap = metricsSnapshot(now);
    expect(snap.playerCalls).toEqual({
      total: 3,
      interactive: 0,
      background: 3,
    });
    expect(snap.refusals).toEqual({ total: 3, botChecks: 3 });
    expect(snap.wall).toEqual({ active: true, until: now + 120_000 });
    expect(snap.serverCooldown).toEqual({ active: false, until: null });
  });

  it("opens a shared cooldown for HTTP 429 with Retry-After, blocking interactive too", async () => {
    let now = 1_000;
    const { yt, asked } = youtube(
      {
        VISIONOS: [
          ok,
          { __http: { status: 429, headers: { "retry-after": "120" } } },
          ok,
        ],
      },
      { now: () => now },
    );
    const cached = await yt.playable("cachedvideo1");
    expect(asked).toHaveLength(1);
    const hit = await yt.playable("ratelimited1", {
      priority: "interactive",
    });
    expect(hit.unplayable?.kind).toBe("unplayable");
    expect(hit.unplayable?.reason).toMatch(/429|rate limited/i);
    expect(asked).toHaveLength(2);
    expect(metricsSnapshot(now).serverCooldown).toEqual({
      active: true,
      until: 1_000 + 120_000,
    });
    // Cached reusable answers still serve.
    expect(await yt.playable("cachedvideo1")).toBe(cached);
    expect(asked).toHaveLength(2);
    // Neither background nor interactive asks before the deadline.
    now = 1_000 + 61_000;
    expect(
      (await yt.playable("blockedbg11", { priority: "background" })).unplayable,
    ).not.toBeNull();
    expect(
      (await yt.playable("blockedint1", { priority: "interactive" }))
        .unplayable,
    ).not.toBeNull();
    expect(asked).toHaveLength(2);
    // Once the deadline passes, asks resume.
    now = 1_000 + 120_001;
    const after = await yt.playable("aftercooldown");
    expect(after.unplayable).toBeNull();
    expect(asked).toHaveLength(3);
    expect(metricsSnapshot(now).serverCooldown.active).toBe(false);
  });

  it("uses a default cooldown for HTTP 429 without Retry-After", async () => {
    let now = 0;
    const { yt, asked } = youtube(
      { VISIONOS: [{ __http: { status: 429 } }, ok] },
      { now: () => now },
    );
    expect((await yt.playable("default429x")).unplayable?.kind).toBe(
      "unplayable",
    );
    expect(asked).toHaveLength(1);
    expect(metricsSnapshot(now).serverCooldown.until).toBe(60_000);
    now = 59_999;
    expect(
      (await yt.playable("stillheld11", { priority: "interactive" }))
        .unplayable,
    ).not.toBeNull();
    expect(asked).toHaveLength(1);
    now = 60_000;
    expect((await yt.playable("afterdefaul")).unplayable).toBeNull();
    expect(asked).toHaveLength(2);
  });

  it("honours Retry-After on another HTTP error too", async () => {
    let now = 0;
    const { yt, asked } = youtube(
      {
        VISIONOS: [
          { __http: { status: 503, headers: { "retry-after": "30" } } },
          ok,
        ],
      },
      { now: () => now },
    );
    const hit = await yt.playable("other503xxx", { priority: "interactive" });
    expect(hit.unplayable?.reason).toMatch(/503|retry-after/i);
    expect(asked).toHaveLength(1);
    now = 29_999;
    expect(
      (await yt.playable("held503xxxx", { priority: "interactive" }))
        .unplayable,
    ).not.toBeNull();
    expect(asked).toHaveLength(1);
    now = 30_000;
    expect((await yt.playable("after503xxx")).unplayable).toBeNull();
    expect(asked).toHaveLength(2);
  });
});
