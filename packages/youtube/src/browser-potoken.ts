import { type Browser, chromium, type Page } from "playwright-core";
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
 * JSDOM's fake canvas, which YouTube stopped accepting.
 */
export class BrowserPoTokenMinter implements PoTokenProvider {
  #browser: Browser | undefined;
  #launching: Promise<Browser> | undefined;
  #active: Session | undefined;
  #creating: Promise<Session> | undefined;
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
    await this.#creating?.catch(() => undefined);
    await this.#shutdown();
  }

  async #session(visitorData: string | undefined): Promise<Session> {
    const current = this.#active;
    if (
      current &&
      current.visitorData === visitorData &&
      !current.page.isClosed() &&
      Date.now() < current.expiresAt
    )
      return current;
    if (current) this.#retire(current);
    if (!this.#creating) {
      const creating = this.#create(visitorData);
      this.#creating = creating;
      creating.then(
        (made) => {
          if (this.#closed) {
            void made.page.close().catch(() => {});
            return;
          }
          this.#active = made;
          this.#creating = undefined;
        },
        () => {
          this.#creating = undefined;
        },
      );
    }
    return this.#creating as Promise<Session>;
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
    await active?.page.close().catch(() => {});
    await Promise.all(retired.map((s) => s.page.close().catch(() => {})));
    await browser?.close().catch(() => {});
  }

  async #getBrowser(): Promise<Browser> {
    if (this.#browser?.isConnected()) return this.#browser;
    if (!this.#launching) {
      const launch = chromium
        .launch({
          executablePath:
            process.env.OWNTUBE_CHROMIUM_PATH || "/usr/bin/chromium",
          headless: !process.env.DISPLAY,
          args: [
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--disable-blink-features=AutomationControlled",
          ],
          timeout: TIMEOUT_MS,
        })
        .then((browser) => {
          browser.on("disconnected", () => {
            if (this.#browser === browser) this.#browser = undefined;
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
      page = await (await this.#getBrowser()).newPage({
        userAgent,
        locale: "en-US",
      });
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
