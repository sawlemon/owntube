import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { launchMock } = vi.hoisted(() => ({ launchMock: vi.fn() }));

vi.mock("playwright-core", () => ({
  chromium: { launch: launchMock },
}));

import { BrowserPoTokenMinter } from "./browser-potoken.ts";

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
const PAGE_HTML = `<script>ytcfg.set({"VISITOR_DATA":"Cgt","INNERTUBE_CLIENT_VERSION":"2.20261130.09.00"});</script>
<script>(function(){window.ytAtN({'R': '${escaped}','T': 'AZd7'});})();</script>`;

function makeFetch(options: { failGenerateIt?: boolean } = {}) {
  let currentVisitor: string | undefined;
  const homeVisitors: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url === "https://www.youtube.com/") {
      const headers = new Headers(init?.headers);
      currentVisitor = headers.get("x-goog-visitor-id") ?? undefined;
      homeVisitors.push(currentVisitor ?? "");
      return new Response(PAGE_HTML, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (url.includes("GenerateIT")) {
      if (options.failGenerateIt)
        return new Response("failed", { status: 500 });
      return new Response(JSON.stringify(["integrity-token", 3600]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("interpreter", { status: 200 });
  };
  return { fetch, currentVisitor: () => currentVisitor, homeVisitors };
}

interface FakePage {
  visitor: string | undefined;
  closed: boolean;
  setDefaultTimeout: (ms: number) => void;
  route: (pattern: string, handler: unknown) => Promise<void>;
  goto: (url: string, options?: unknown) => Promise<void>;
  evaluate: (fn: unknown, arg?: unknown) => Promise<unknown>;
  isClosed: () => boolean;
  close: () => Promise<void>;
}

function makeBrowser(
  visitorOf: () => string | undefined,
  onClose?: () => void,
) {
  const pages: FakePage[] = [];
  let connected = true;
  const browser = {
    isConnected: () => connected,
    on: () => {},
    newPage: async () => {
      const visitor = visitorOf();
      const page: FakePage = {
        visitor,
        closed: false,
        setDefaultTimeout: () => {},
        route: async () => {},
        goto: async () => {},
        evaluate: async (_fn, arg) => {
          if (
            arg &&
            typeof arg === "object" &&
            "script" in (arg as Record<string, unknown>)
          )
            return "BOTGUARD_RESPONSE";
          const binding =
            arg && typeof arg === "object" && "binding" in arg
              ? String((arg as { binding: unknown }).binding)
              : "";
          return `${visitor ?? "unknown"}:${binding}`;
        },
        isClosed: () => page.closed,
        close: async () => {
          page.closed = true;
        },
      };
      pages.push(page);
      return page;
    },
    close: async () => {
      connected = false;
      onClose?.();
    },
  };
  return { browser, pages };
}

describe("BrowserPoTokenMinter", () => {
  const previousChromium = process.env.OWNTUBE_CHROMIUM_PATH;

  beforeEach(() => {
    launchMock.mockReset();
    process.env.OWNTUBE_CHROMIUM_PATH = "/fake/chromium";
  });

  afterEach(() => {
    vi.useRealTimers();
    if (previousChromium === undefined)
      delete process.env.OWNTUBE_CHROMIUM_PATH;
    else process.env.OWNTUBE_CHROMIUM_PATH = previousChromium;
  });

  it("gives concurrent visitor requests their own page and token", async () => {
    const fetchState = makeFetch();
    const { browser, pages } = makeBrowser(fetchState.currentVisitor);
    launchMock.mockResolvedValue(browser);
    const minter = new BrowserPoTokenMinter({
      fetch: fetchState.fetch,
      userAgent: "UA",
    });
    const [a, b] = await Promise.all([
      minter.mintVisitor("VA"),
      minter.mintVisitor("VB"),
    ]);
    expect(a).toBe("VA:VA");
    expect(b).toBe("VB:VB");
    expect(launchMock).toHaveBeenCalledTimes(1);
    expect(pages.map((p) => p.visitor)).toEqual(["VA", "VB"]);
    await minter.close();
  });

  it("releases the mint counter after a failed session so idle shutdown closes the browser", async () => {
    vi.useFakeTimers();
    const fetchState = makeFetch({ failGenerateIt: true });
    let closed = 0;
    const { browser } = makeBrowser(fetchState.currentVisitor, () => {
      closed++;
    });
    launchMock.mockResolvedValue(browser);
    const minter = new BrowserPoTokenMinter({
      fetch: fetchState.fetch,
      userAgent: "UA",
    });
    await expect(minter.mintVisitor("VC")).rejects.toThrow(/GenerateIT/);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(closed).toBe(1);
    await minter.close();
  });
});
