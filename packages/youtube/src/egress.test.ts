import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEgress } from "./egress.ts";

let server: Server;
let base: string;
let flakyHits = 0;
let flakyPostHits = 0;
let downHits = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/flaky") {
      flakyHits++;
      if (flakyHits <= 2) {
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
        if (flakyPostHits <= 1) {
          req.socket.destroy();
          return;
        }
        res.end(body);
      });
    } else if (req.url === "/down") {
      downHits++;
      req.socket.destroy();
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

  it("retries a connection that dropped before the server answered", async () => {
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

  it("replays a POST body when retrying", async () => {
    flakyPostHits = 0;
    const retrying = createEgress({ retryDelaysMs: [10] });
    try {
      const res = await retrying.fetch()(`${base}/flaky-post`, {
        method: "POST",
        body: "hello=1",
      });
      expect(await res.text()).toBe("hello=1");
      expect(flakyPostHits).toBe(2);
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
});
