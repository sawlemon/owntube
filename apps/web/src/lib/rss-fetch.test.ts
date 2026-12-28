import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchYouTubeRss,
  resetRssBackoff,
  rssBackoffActive,
} from "@/lib/rss-fetch";

const URL_BASE = "https://www.youtube.com/feeds/videos.xml";

describe("rss fetch backoff and admission queue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-01T00:00:00Z"));
    // Empty values exercise the built-in defaults (1 concurrent, 300 ms).
    vi.stubEnv("OWNTUBE_RSS_PACE_MS", "");
    vi.stubEnv("OWNTUBE_RSS_MAX_CONCURRENT", "");
    resetRssBackoff();
  });

  afterEach(() => {
    resetRssBackoff();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("paces upstream starts and keeps at most one request in flight by default", async () => {
    const starts: number[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchMock = vi.fn(async () => {
      starts.push(Date.now());
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 60));
      inFlight -= 1;
      return new Response("<feed/>", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    let done = 0;
    const promises = [1, 2, 3].map((i) =>
      fetchYouTubeRss(`${URL_BASE}?channel_id=channel-${i}`).then((resp) => {
        done += 1;
        return resp;
      }),
    );
    for (let step = 0; step < 50 && done < 3; step++) {
      await vi.advanceTimersByTimeAsync(100);
    }
    const responses = await Promise.all(promises);

    expect(responses.every((resp) => resp?.status === 200)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(maxInFlight).toBe(1);
    expect(starts).toHaveLength(3);
    for (let i = 1; i < starts.length; i++) {
      expect((starts[i] ?? 0) - (starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(
        300,
      );
    }
  });

  it.each([200, 404])(
    "a late %i from a request started before a 429 does not clear the cooldown",
    async (lateStatus) => {
      vi.stubEnv("OWNTUBE_RSS_PACE_MS", "0");
      vi.stubEnv("OWNTUBE_RSS_MAX_CONCURRENT", "2");
      let resolveSlow!: (resp: Response) => void;
      const slowResponse = new Promise<Response>((resolve) => {
        resolveSlow = resolve;
      });
      let limitedStarted = false;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: string | URL) => {
          const url = String(input);
          if (url.includes("slow=")) return slowResponse;
          limitedStarted = true;
          return Promise.resolve(
            new Response(null, {
              status: 429,
              headers: { "retry-after": "300" },
            }),
          );
        }),
      );

      const slow = fetchYouTubeRss(`${URL_BASE}?slow=1`);
      const limited = fetchYouTubeRss(`${URL_BASE}?limited=1`);
      expect(limitedStarted).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(rssBackoffActive()).toBe(true);

      resolveSlow(new Response("<feed/>", { status: lateStatus }));
      const [slowResp, limitedResp] = await Promise.all([slow, limited]);
      expect(slowResp?.status).toBe(lateStatus);
      expect(limitedResp?.status).toBe(429);
      expect(rssBackoffActive()).toBe(true);

      await vi.advanceTimersByTimeAsync(290_000);
      expect(rssBackoffActive()).toBe(true);
      await vi.advanceTimersByTimeAsync(11_000);
      expect(rssBackoffActive()).toBe(false);
    },
  );

  it("honors Retry-After delta-seconds", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(null, { status: 429, headers: { "retry-after": "120" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect((await fetchYouTubeRss(URL_BASE))?.status).toBe(429);
    expect(rssBackoffActive()).toBe(true);
    expect(await fetchYouTubeRss(URL_BASE)).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(119_000);
    expect(rssBackoffActive()).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(rssBackoffActive()).toBe(false);
  });

  it("honors Retry-After HTTP-date and clamps it to the maximum", async () => {
    const retryAt = new Date(Date.now() + 600_000).toUTCString();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(null, {
            status: 503,
            headers: { "retry-after": retryAt },
          }),
      ),
    );
    expect((await fetchYouTubeRss(URL_BASE))?.status).toBe(503);
    await vi.advanceTimersByTimeAsync(599_000);
    expect(rssBackoffActive()).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(rssBackoffActive()).toBe(false);

    resetRssBackoff();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(null, {
            status: 429,
            headers: { "retry-after": "86400" },
          }),
      ),
    );
    expect((await fetchYouTubeRss(URL_BASE))?.status).toBe(429);
    await vi.advanceTimersByTimeAsync(3_599_000);
    expect(rssBackoffActive()).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(rssBackoffActive()).toBe(false);
  });

  it("clamps a tiny Retry-After to the minimum", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(null, { status: 429, headers: { "retry-after": "1" } }),
      ),
    );
    expect((await fetchYouTubeRss(URL_BASE))?.status).toBe(429);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(rssBackoffActive()).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(rssBackoffActive()).toBe(false);
  });

  it("escalates 429/503 backoff 5→10→20→40→60 minutes and caps at 60", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    const delays = [
      300_000, 600_000, 1_200_000, 2_400_000, 3_600_000, 3_600_000,
    ];

    for (const [index, delay] of delays.entries()) {
      const resp = await fetchYouTubeRss(`${URL_BASE}?failure=${index}`);
      expect(resp?.status).toBe(429);
      expect(rssBackoffActive()).toBe(true);
      await vi.advanceTimersByTimeAsync(delay - 1_000);
      expect(rssBackoffActive()).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(rssBackoffActive()).toBe(false);
    }
    expect(fetchMock).toHaveBeenCalledTimes(delays.length);
  });

  it("admits a single recovery probe after expiry; its success clears backoff", async () => {
    vi.stubEnv("OWNTUBE_RSS_PACE_MS", "0");
    vi.stubEnv("OWNTUBE_RSS_MAX_CONCURRENT", "2");
    let calls = 0;
    let resolveProbe!: (resp: Response) => void;
    const probeResponse = new Promise<Response>((resolve) => {
      resolveProbe = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string | URL) => {
        calls += 1;
        if (String(input).includes("first=")) {
          return Promise.resolve(new Response(null, { status: 503 }));
        }
        if (String(input).includes("probe=")) return probeResponse;
        return Promise.resolve(new Response("<feed/>", { status: 200 }));
      }),
    );

    expect((await fetchYouTubeRss(`${URL_BASE}?first=1`))?.status).toBe(503);
    expect(rssBackoffActive()).toBe(true);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(rssBackoffActive()).toBe(false);

    const probe = fetchYouTubeRss(`${URL_BASE}?probe=1`);
    const queued = fetchYouTubeRss(`${URL_BASE}?queued=1`);
    await vi.advanceTimersByTimeAsync(1);
    // Only the single probe starts; the second request waits despite room.
    expect(calls).toBe(2);
    expect(rssBackoffActive()).toBe(false);

    resolveProbe(new Response("<feed/>", { status: 200 }));
    const [probeResp, queuedResp] = await Promise.all([probe, queued]);
    expect(probeResp?.status).toBe(200);
    expect(queuedResp?.status).toBe(200);
    expect(calls).toBe(3);
    expect(rssBackoffActive()).toBe(false);
  });

  it("does not burst a 233-channel warm wave: paced, one at a time", async () => {
    const starts: number[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchMock = vi.fn(async () => {
      starts.push(Date.now());
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      inFlight -= 1;
      return new Response("<feed/>", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const promises = Array.from({ length: 233 }, (_, i) =>
      fetchYouTubeRss(`${URL_BASE}?channel_id=ch-${i}`),
    );
    for (let step = 0; step < 260 && starts.length < 233; step++) {
      await vi.advanceTimersByTimeAsync(300);
    }
    const responses = await Promise.all(promises);

    expect(responses).toHaveLength(233);
    expect(responses.every((resp) => resp?.status === 200)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(233);
    expect(maxInFlight).toBe(1);
    expect(starts).toHaveLength(233);
    for (let i = 1; i < starts.length; i++) {
      expect((starts[i] ?? 0) - (starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(
        300,
      );
    }
  });
});
