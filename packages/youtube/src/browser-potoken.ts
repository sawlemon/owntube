import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from "playwright-core";
import {
  fetchShortIntegrityToken,
  homeChallenge,
  homeConfig,
  homeEventId,
  type PoTokenMinterOptions,
  type PoTokenProvider,
} from "./potoken.ts";

const HOME = "https://www.youtube.com/";
const TIMEOUT_MS = 25_000;
const IDLE_CLOSE_MS = 10 * 60_000;
const LIGHTPANDA_PATH = "/usr/local/bin/lightpanda";
const STOP_TIMEOUT_MS = 2_000;
/** At most one forced browser-session refresh per verdict (TypeType's 30 s). */
const FORCED_REFRESH_COOLDOWN_MS = 30_000;

type Session = {
  page: Page;
  /** The visitor identity the BotGuard challenge and integrity token belong to. */
  visitorData: string | undefined;
  integrityToken: string;
  expiresAt: number;
  issued: Set<string>;
  trusted: boolean;
};

type BotGuardGlobal = typeof globalThis & {
  yt?: unknown;
  __wpo?: unknown[];
  __mintFunction?: (bytes: Uint8Array) => Promise<Uint8Array>;
  __mintIntegrityToken?: string;
};

/**
 * Runs BotGuard's challenge from YouTube's home page in the page's own
 * JavaScript context, using the visitor identity's challenge (the page and
 * gateway share the host's egress address). No page resource is loaded over
 * the network; the challenge, interpreter and integrity token come through
 * the gateway's egress fetch, and the page itself only computes BotGuard's
 * VM and PO-token signature. This is the real-browser replacement for
 * JSDOM's fake canvas, which YouTube stopped accepting: Lightpanda (a small
 * Zig browser with V8 and CDP) when installed, otherwise Chromium.
 */
export class BrowserPoTokenMinter implements PoTokenProvider {
  #browser: Browser | undefined;
  #launching: Promise<Browser> | undefined;
  #browserProcess: ChildProcess | undefined;
  /** Lightpanda allows one created context at a time; pages share it. */
  #browserContext: BrowserContext | undefined;
  #active: Session | undefined;
  #creating:
    | { visitorData: string | undefined; done: Promise<Session> }
    | undefined;
  #retired: Session[] = [];
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #mints = 0;
  #lastForcedRefreshAt = 0;
  #closed = false;
  readonly #options: PoTokenMinterOptions;

  constructor(options: PoTokenMinterOptions) {
    this.#options = options;
  }

  async mintVisitor(visitorData: string): Promise<string> {
    return this.#mint(visitorData, visitorData);
  }

  async mintContent(videoId: string, visitorData?: string): Promise<string> {
    return this.#mint(videoId, visitorData);
  }

  async #mint(
    binding: string,
    visitorData: string | undefined,
  ): Promise<string> {
    if (this.#closed) throw new Error("potoken: browser closed");
    this.#mints++;
    this.#touch();
    try {
      const session = await this.#session(visitorData);
      try {
        const token = await withTimeout(
          session.page.evaluate(mintPoTokenInPage, {
            token: session.integrityToken,
            binding,
          }),
          TIMEOUT_MS,
          "potoken: browser mint timed out",
        );
        if (session.issued.size >= 1000) session.issued.clear();
        session.issued.add(token);
        return token;
      } catch (error) {
        this.#retire(session);
        throw error;
      }
    } finally {
      this.#mints--;
      this.#touch();
    }
  }

  report(token: string, verdict: "accepted" | "pending" | "rejected"): void {
    const session = this.#active;
    if (!session?.issued.has(token)) return;
    if (verdict === "accepted") session.trusted = true;
    else if (verdict === "rejected" || !session.trusted) {
      const now = Date.now();
      if (now - this.#lastForcedRefreshAt < FORCED_REFRESH_COOLDOWN_MS) {
        this.#options.log?.(
          `po token: browser token ${verdict}; keeping browser session (refresh cooldown)`,
        );
        return;
      }
      this.#lastForcedRefreshAt = now;
      this.#options.log?.(
        `po token: browser token ${verdict}; refreshing browser session`,
      );
      this.#retire(session);
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = undefined;
    await this.#creating?.done.catch(() => undefined);
    await this.#shutdown();
  }

  async #session(visitorData: string | undefined): Promise<Session> {
    for (;;) {
      if (this.#closed) throw new Error("potoken: browser closed");
      const current = this.#active;
      if (
        current &&
        current.visitorData === visitorData &&
        !current.page.isClosed() &&
        Date.now() < current.expiresAt
      )
        return current;
      const creating = this.#creating;
      if (creating) {
        if (creating.visitorData === visitorData) return creating.done;
        // Another visitor's page is being made; wait for it to finish, then
        // create the one this caller asked for instead of sharing the wrong
        // visitor's page and integrity token.
        await creating.done.catch(() => undefined);
        continue;
      }
      if (current) this.#retire(current);
      const slot: {
        visitorData: string | undefined;
        done: Promise<Session>;
      } = {
        visitorData,
        done: Promise.resolve() as unknown as Promise<Session>,
      };
      const done = (async () => {
        try {
          const made = await this.#create(visitorData);
          if (this.#closed) {
            await made.page.close().catch(() => {});
            throw new Error("potoken: browser closed");
          }
          this.#active = made;
          return made;
        } finally {
          if (this.#creating === slot) this.#creating = undefined;
        }
      })();
      slot.done = done;
      this.#creating = slot;
      return done;
    }
  }

  #retire(session: Session): void {
    if (this.#active === session) this.#active = undefined;
    if (session.page.isClosed()) return;
    this.#retired.push(session);
    setTimeout(() => {
      this.#retired = this.#retired.filter((s) => s !== session);
      void session.page.close().catch(() => {});
    }, 60_000).unref();
  }

  #touch(): void {
    if (this.#closed) return;
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined;
      if (this.#closed || this.#mints > 0 || this.#creating) {
        this.#touch();
        return;
      }
      void this.#shutdown();
    }, IDLE_CLOSE_MS).unref();
  }

  async #shutdown(): Promise<void> {
    const active = this.#active;
    this.#active = undefined;
    const retired = this.#retired;
    this.#retired = [];
    const browser = this.#browser;
    this.#browser = undefined;
    const context = this.#browserContext;
    this.#browserContext = undefined;
    const child = this.#browserProcess;
    this.#browserProcess = undefined;
    await active?.page.close().catch(() => {});
    await Promise.all(retired.map((s) => s.page.close().catch(() => {})));
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    if (child) await stopProcess(child);
  }

  async #getBrowser(): Promise<Browser> {
    if (this.#browser?.isConnected()) return this.#browser;
    if (!this.#launching) {
      const launch = this.#launchBrowser().then((browser) => {
        browser.on("disconnected", () => {
          if (this.#browser === browser) {
            this.#browser = undefined;
            this.#browserContext = undefined;
          }
        });
        return browser;
      });
      this.#launching = launch;
      launch.then(
        (browser) => {
          this.#browser = browser;
          if (this.#launching === launch) this.#launching = undefined;
        },
        () => {
          if (this.#launching === launch) this.#launching = undefined;
        },
      );
    }
    return this.#launching;
  }

  async #launchBrowser(): Promise<Browser> {
    const chromiumPath = process.env.OWNTUBE_CHROMIUM_PATH;
    if (!chromiumPath) {
      const lightpanda = process.env.OWNTUBE_LIGHTPANDA_PATH || LIGHTPANDA_PATH;
      if (existsSync(lightpanda)) return this.#launchLightpanda(lightpanda);
    }
    return chromium.launch({
      executablePath: chromiumPath || "/usr/bin/chromium",
      headless: !process.env.DISPLAY,
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--disable-blink-features=AutomationControlled",
      ],
      timeout: TIMEOUT_MS,
    });
  }

  async #launchLightpanda(path: string): Promise<Browser> {
    const port = await freePort();
    let stderr = "";
    const child = spawn(
      path,
      [
        "serve",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--log-level",
        "error",
      ],
      {
        env: { ...process.env, LIGHTPANDA_DISABLE_TELEMETRY: "true" },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-1000);
    });
    let spawnError: Error | undefined;
    child.once("error", (error) => {
      spawnError = error;
    });
    let browser: Browser | undefined;
    try {
      await waitForCdp(
        port,
        child,
        () => spawnError,
        () => stderr,
      );
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      // Playwright's browser.newPage() makes a new context per page, but
      // Lightpanda accepts only one; reuse one context for every page.
      this.#browserContext = await browser.newContext({
        userAgent: this.#options.userAgent,
        locale: "en-US",
      });
      this.#browserProcess = child;
      browser.once("disconnected", () => {
        if (this.#browserProcess === child) {
          this.#browserProcess = undefined;
          void stopProcess(child);
        }
      });
      return browser;
    } catch (error) {
      this.#browserContext = undefined;
      this.#browserProcess = undefined;
      await browser?.close().catch(() => {});
      await stopProcess(child);
      throw error;
    }
  }

  async #newPage(): Promise<Page> {
    const browser = await this.#getBrowser();
    if (this.#browserContext) return this.#browserContext.newPage();
    return browser.newPage({
      userAgent: this.#options.userAgent,
      locale: "en-US",
    });
  }

  async #create(visitorData: string | undefined): Promise<Session> {
    const { fetch, userAgent } = this.#options;
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const pageResponse = await fetch(HOME, {
      headers: {
        "user-agent": userAgent,
        "accept-language": "en-US,en;q=0.9",
        cookie: "SOCS=CAI",
        ...(visitorData ? { "x-goog-visitor-id": visitorData } : {}),
      },
      signal,
    });
    if (!pageResponse.ok)
      throw new Error(`potoken: home page ${pageResponse.status}`);
    const html = await pageResponse.text();
    const config = homeConfig(html);
    const challenge = homeChallenge(html);
    const eventId =
      homeEventId(html) ??
      (typeof config.EVENT_ID === "string" ? config.EVENT_ID : undefined);
    const interpreterResponse = await fetch(
      new URL(challenge.interpreterUrl, HOME),
      {
        headers: { "user-agent": userAgent },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!interpreterResponse.ok)
      throw new Error(`potoken: interpreter ${interpreterResponse.status}`);
    const interpreter = await interpreterResponse.text();

    let page: Page | undefined;
    try {
      page = await this.#newPage();
      page.setDefaultTimeout(TIMEOUT_MS);
      // Never let the page download third-party scripts or ads. Fetch the
      // challenge and interpreter via the gateway's egress instead.
      await page.route("**/*", async (route) => {
        if (route.request().url() === HOME) {
          await route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<!doctype html><html><body></body></html>",
          });
        } else await route.abort();
      });
      await page.goto(HOME, { waitUntil: "domcontentloaded" });
      const botguardResponse = await withTimeout(
        page.evaluate(runBotGuardInPage, {
          script: interpreter,
          program: challenge.program,
          globalName: challenge.globalName,
          eventId,
          config,
        }),
        TIMEOUT_MS,
        "potoken: BotGuard snapshot timed out",
      );
      const { integrityToken, estimatedTtlSecs } =
        await fetchShortIntegrityToken(
          fetch,
          userAgent,
          botguardResponse,
          TIMEOUT_MS,
        );
      return {
        page,
        visitorData,
        integrityToken,
        expiresAt: Date.now() + Math.max(60, estimatedTtlSecs ?? 3600) * 800,
        issued: new Set(),
        trusted: false,
      };
    } catch (error) {
      await page?.close().catch(() => {});
      throw error;
    }
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (typeof address !== "object" || address === null) {
        server.close();
        reject(new Error("potoken: no free port"));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function stopProcess(child: ChildProcess): Promise<void> {
  if (
    child.exitCode !== null ||
    child.signalCode !== null ||
    child.pid === undefined
  )
    return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, STOP_TIMEOUT_MS);
    timer.unref();
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

async function waitForCdp(
  port: number,
  child: ChildProcess,
  spawnError: () => Error | undefined,
  stderr: () => string,
): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    const error = spawnError();
    if (error)
      throw new Error(`potoken: Lightpanda spawn failed: ${error.message}`);
    if (child.exitCode !== null || child.signalCode !== null) {
      const detail = stderr().trim();
      throw new Error(
        `potoken: Lightpanda exited before CDP was ready${detail ? `: ${detail}` : ""}`,
      );
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1000),
      });
      if (res.ok) return;
    } catch {
      // The CDP server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("potoken: Lightpanda CDP timed out");
}

async function runBotGuardInPage(args: {
  script: string;
  program: string;
  globalName: string;
  eventId: string | undefined;
  config: Record<string, unknown>;
}): Promise<string> {
  const g = globalThis as BotGuardGlobal & Record<string, unknown>;
  g.yt = {
    config_: {
      ...args.config,
      ...(args.eventId ? { EVENT_ID: args.eventId } : {}),
    },
  };
  new Function(args.script)();
  const vm = g[args.globalName] as
    | { a?: (...args: unknown[]) => void }
    | undefined;
  if (!vm?.a) throw new Error("potoken: BotGuard VM not found");
  let snapshot: ((...args: unknown[]) => void) | undefined;
  const noop = () => undefined;
  const wpo: unknown[] = [];
  vm.a(
    args.program,
    (fn: (...args: unknown[]) => void) => {
      snapshot = fn;
    },
    true,
    undefined,
    noop,
    [[], []],
    undefined,
    false,
    [noop, noop, noop, noop, noop],
  );
  for (let n = 0; !snapshot && n < 1000; n++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  if (!snapshot) throw new Error("potoken: BotGuard snapshot timed out");
  g.__wpo = wpo;
  return new Promise<string>((resolve) => {
    snapshot?.(
      (result: unknown) => resolve(String(result)),
      [undefined, undefined, wpo, undefined],
    );
  });
}

async function mintPoTokenInPage(args: {
  token: string;
  binding: string;
}): Promise<string> {
  const g = globalThis as BotGuardGlobal;
  let mintFn = g.__mintFunction;
  if (typeof mintFn !== "function" || g.__mintIntegrityToken !== args.token) {
    const getMinter = g.__wpo?.[0];
    if (typeof getMinter !== "function")
      throw new Error("potoken: no browser minter");
    const b64 = args.token
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .replace(/\./g, "=");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    const created = await (
      getMinter as (input: Uint8Array) => Promise<unknown>
    )(bytes);
    if (typeof created !== "function")
      throw new Error("potoken: BotGuard refused the integrity token");
    mintFn = created as (input: Uint8Array) => Promise<Uint8Array>;
    g.__mintFunction = mintFn;
    g.__mintIntegrityToken = args.token;
  }
  const result = await mintFn(new TextEncoder().encode(args.binding));
  if (!(result instanceof Uint8Array) || !result.length)
    throw new Error("potoken: BotGuard minted nothing");
  let bin = "";
  for (let i = 0; i < result.length; i++)
    bin += String.fromCharCode(result[i] as number);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
