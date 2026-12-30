import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEgress } from "./egress.ts";

let server: Server;
let base: string;
let flakyHits = 0;
let flakyOnceHits = 0;
let flakyPostHits = 0;
let flakyPostBodies: string[] = [];
let downHits = 0;
let resetHits = 0;
let statusHits: Record<string, number> = {};

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/flaky") {
      flakyHits++;
      if (flakyHits <= 2) {
        req.socket.destroy();
        return;
      }
      res.end("ok");
    } else if (req.url === "/flaky-once") {
      flakyOnceHits++;
      if (flakyOnceHits <= 1) {
        req.socket.destroy();
        return;
      }
      res.end("ok");
    } else if (req.url === "/flaky-post") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        flakyPostHits++;
        flakyPostBodies.push(body);
        if (flakyPostHits <= 1) {
          req.socket.destroy();
          return;
        }
        res.end(body);
      });
    } else if (req.url === "/reset") {
      resetHits++;
      req.socket.destroy();
    } else if (req.url === "/down") {
      downHits++;
      req.socket.destroy();
    } else if (req.url?.startsWith("/status-")) {
      req.resume();
      const status = Number(req.url.slice("/status-".length));
      const key = String(status);
      statusHits[key] = (statusHits[key] ?? 0) + 1;
      res
        .writeHead(status, status === 429 ? { "retry-after": "60" } : {})
        .end("refused");
    } else if (req.url === "/echo") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => res.end(body));
    } else if (req.url === "/redirect") {
      res.writeHead(302, { location: "/whoami" }).end();
    } else if (req.url === "/slow") {
      setTimeout(() => res.end("late"), 2_000);
    } else {
      res.end(req.socket.remoteAddress);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "::", resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function errorWithCode(code: string): Error {
  return Object.assign(new Error(code), { code });
}

function fetchFailed(cause: unknown): TypeError {
  return new TypeError("fetch failed", { cause });
}

function stubGlobalFetch(
  handler: (
    call: number,
    realFetch: typeof globalThis.fetch,
    input: string | URL | Request,
    init: RequestInit | undefined,
  ) => Promise<Response>,
): { calls: () => number; restore: () => void } {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (input, init) => {
    calls += 1;
    return handler(calls, original, input, init);
  };
  return {
    calls: () => calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

describe("createEgress", () => {
  const egress = createEgress({ timeoutMs: 1_000 });
  afterAll(() => egress.close());

  it("leaves from the requested local address", async () => {
    const v4 = await (
      await egress.fetch("127.0.0.1")(
        `${base.replace("localhost", "127.0.0.1")}/whoami`,
      )
    ).text();
    expect(v4).toMatch(/127\.0\.0\.1$/);
    const v6 = await (
      await egress.fetch("::1")(`${base.replace("localhost", "[::1]")}/whoami`)
    ).text();
    expect(v6).toBe("::1");
  });

  it("reaches a dual-stack name over the family of the source address", async () => {
    const v4 = await (await egress.fetch("0.0.0.0")(`${base}/whoami`)).text();
    expect(v4).toMatch(/127\.0\.0\.1$/);
    const v6 = await (await egress.fetch("::")(`${base}/whoami`)).text();
    expect(v6).toBe("::1");
  });

  it("passes redirect: manual through", async () => {
    const res = await egress.fetch()(`${base}/redirect`, {
      redirect: "manual",
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/whoami");
  });

  it("passes the caller's abort signal through", async () => {
    const controller = new AbortController();
    const pending = egress.fetch()(`${base}/slow`, {
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toThrow(/abort/i);
  });

  it("gives up on a server that does not answer in time", async () => {
    await expect(egress.fetch()(`${base}/slow`)).rejects.toThrow();
  });

  it("retries a bodyless GET after a socket disconnect", async () => {
    flakyHits = 0;
    const retrying = createEgress({ retryDelaysMs: [10, 10] });
    try {
      const res = await retrying.fetch()(`${base}/flaky`);
      expect(await res.text()).toBe("ok");
      expect(flakyHits).toBe(3);
    } finally {
      await retrying.close();
    }
  });

  it("does not replay a delivered POST after the socket disconnects", async () => {
    flakyPostHits = 0;
    flakyPostBodies = [];
    const retrying = createEgress({ retryDelaysMs: [10, 10] });
    try {
      await expect(
        retrying.fetch()(`${base}/flaky-post`, {
          method: "POST",
          body: "hello=1",
          redirect: "manual",
        }),
      ).rejects.toThrow();
      expect(flakyPostHits).toBe(1);
      expect(flakyPostBodies).toEqual(["hello=1"]);
    } finally {
      await retrying.close();
    }
  });

  it("does not replay a one-shot async-iterable POST body", async () => {
    flakyPostHits = 0;
    flakyPostBodies = [];
    let yields = 0;
    async function* body() {
      yields++;
      yield new TextEncoder().encode("abc");
    }
    const retrying = createEgress({ retryDelaysMs: [10, 10] });
    try {
      await expect(
        retrying.fetch()(`${base}/flaky-post`, {
          method: "POST",
          body: body(),
          duplex: "half",
          redirect: "manual",
        }),
      ).rejects.toThrow();
      expect(flakyPostHits).toBe(1);
      expect(flakyPostBodies).toEqual(["abc"]);
      expect(yields).toBe(1);
    } finally {
      await retrying.close();
    }
  });

  it("stops after the configured number of retries", async () => {
    downHits = 0;
    const retrying = createEgress({ retryDelaysMs: [10, 10] });
    try {
      await expect(retrying.fetch()(`${base}/down`)).rejects.toThrow();
      expect(downHits).toBe(3);
    } finally {
      await retrying.close();
    }
  });

  it("cancels a retry delay promptly when init.signal aborts", async () => {
    resetHits = 0;
    const retrying = createEgress({ retryDelaysMs: [1_000] });
    try {
      const controller = new AbortController();
      const started = performance.now();
      const pending = retrying.fetch()(`${base}/reset`, {
        signal: controller.signal,
      });
      const timer = setTimeout(
        () => controller.abort(new Error("caller gave up")),
        25,
      );
      try {
        await expect(pending).rejects.toThrow("caller gave up");
        expect(performance.now() - started).toBeLessThan(500);
        expect(resetHits).toBe(1);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      await retrying.close();
    }
  });

  it("honors Request.signal during a retry delay", async () => {
    resetHits = 0;
    const retrying = createEgress({ retryDelaysMs: [1_000] });
    try {
      const controller = new AbortController();
      const request = new Request(`${base}/reset`, {
        signal: controller.signal,
      });
      const started = performance.now();
      const pending = retrying.fetch()(request);
      const timer = setTimeout(
        () => controller.abort(new Error("request gave up")),
        25,
      );
      try {
        await expect(pending).rejects.toThrow("request gave up");
        expect(performance.now() - started).toBeLessThan(500);
        expect(resetHits).toBe(1);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      await retrying.close();
    }
  });

  it("lets init.signal override Request.signal for retries", async () => {
    flakyOnceHits = 0;
    const retrying = createEgress({ retryDelaysMs: [80] });
    try {
      const requestController = new AbortController();
      requestController.abort(new Error("stale request signal"));
      const request = new Request(`${base}/flaky-once`, {
        signal: requestController.signal,
      });
      const initController = new AbortController();
      const res = await retrying.fetch()(request, {
        signal: initController.signal,
      });
      expect(await res.text()).toBe("ok");
      expect(flakyOnceHits).toBe(2);
    } finally {
      await retrying.close();
    }
  });

  it("returns HTTP refusals without retrying them", async () => {
    statusHits = {};
    const retrying = createEgress({ retryDelaysMs: [10, 10] });
    try {
      for (const status of [403, 429, 503]) {
        const res = await retrying.fetch()(`${base}/status-${status}`);
        expect(res.status).toBe(status);
        await res.text();
        expect(statusHits[String(status)]).toBe(1);
      }
      const refusedPost = await retrying.fetch()(`${base}/status-429`, {
        method: "POST",
        body: "hello=1",
        redirect: "manual",
      });
      expect(refusedPost.status).toBe(429);
      await refusedPost.text();
      expect(statusHits["429"]).toBe(2);
    } finally {
      await retrying.close();
    }
  });

  it("retries a POST on a provable pre-dispatch failure when redirects are manual", async () => {
    const stub = stubGlobalFetch(async (call, real, input, init) => {
      if (call === 1)
        throw fetchFailed(errorWithCode("UND_ERR_CONNECT_TIMEOUT"));
      return real(input, init);
    });
    const retrying = createEgress({ retryDelaysMs: [10] });
    try {
      const res = await retrying.fetch()(`${base}/echo`, {
        method: "POST",
        body: "hello=1",
        redirect: "manual",
      });
      expect(await res.text()).toBe("hello=1");
      expect(stub.calls()).toBe(2);
    } finally {
      await retrying.close();
      stub.restore();
    }
  });

  it("does not retry a POST when redirects may be followed", async () => {
    const stub = stubGlobalFetch(async () => {
      throw fetchFailed(errorWithCode("ECONNREFUSED"));
    });
    const retrying = createEgress({ retryDelaysMs: [10] });
    try {
      await expect(
        retrying.fetch()(`${base}/echo`, {
          method: "POST",
          body: "hello=1",
        }),
      ).rejects.toThrow();
      expect(stub.calls()).toBe(1);
    } finally {
      await retrying.close();
      stub.restore();
    }
  });

  it("does not retry a POST on an aggregate mixing pre-dispatch and ambiguous failures", async () => {
    const mixed = fetchFailed(
      new AggregateError([
        errorWithCode("ECONNREFUSED"),
        errorWithCode("UND_ERR_SOCKET"),
      ]),
    );
    const stub = stubGlobalFetch(async () => {
      throw mixed;
    });
    const retrying = createEgress({ retryDelaysMs: [10] });
    try {
      await expect(
        retrying.fetch()(`${base}/echo`, {
          method: "POST",
          body: "hello=1",
          redirect: "manual",
        }),
      ).rejects.toThrow();
      expect(stub.calls()).toBe(1);
    } finally {
      await retrying.close();
      stub.restore();
    }
  });

  it("does not replay a Request body for a pre-dispatch failure", async () => {
    const stub = stubGlobalFetch(async () => {
      throw fetchFailed(errorWithCode("UND_ERR_CONNECT_TIMEOUT"));
    });
    const retrying = createEgress({ retryDelaysMs: [10] });
    try {
      const request = new Request(`${base}/echo`, {
        method: "POST",
        body: "hello=1",
        redirect: "manual",
      });
      await expect(retrying.fetch()(request)).rejects.toThrow();
      expect(stub.calls()).toBe(1);
    } finally {
      await retrying.close();
      stub.restore();
    }
  });

  it("uses the effective RequestInit method when deciding retries", async () => {
    const stub = stubGlobalFetch(async () => {
      throw fetchFailed(errorWithCode("UND_ERR_SOCKET"));
    });
    const retrying = createEgress({ retryDelaysMs: [10, 10] });
    try {
      const request = new Request(`${base}/echo`, { redirect: "manual" });
      await expect(
        retrying.fetch()(request, {
          method: "POST",
          body: "hello=1",
          redirect: "manual",
        }),
      ).rejects.toThrow();
      expect(stub.calls()).toBe(1);
    } finally {
      await retrying.close();
      stub.restore();
    }
  });
});
