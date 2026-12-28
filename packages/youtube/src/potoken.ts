/// <reference path="./jsdom.d.ts" />
import { BotGuardClient } from "bgutils-js/botguard";
import { buildURL, GOOG_API_KEY } from "bgutils-js/utils";
import { JSDOM } from "jsdom";
import { recordGenerateItAsk } from "./metrics.ts";

/**
 * Mints PO tokens: proof to YouTube that BotGuard vouches for a request.
 * WEB needs a visitor-bound token for the player request and a video/content-
 * bound token for SABR (2026-12-02: without one, SABR sends about a minute of
 * video, then status 3).
 */
export interface PoTokenProvider {
  /** Visitor-bound token for WEB `/player` serviceIntegrityDimensions.poToken. */
  mintVisitor(visitorData: string): Promise<string>;
  /** Content-bound token for SABR/streaming, bound to the video id. */
  mintContent(videoId: string, visitorData?: string): Promise<string>;
  /**
   * YouTube's verdict on a token (SABR's first protection status: 1 taken,
   * anything else turned down, and any later 3). A turned-down token's
   * minter is replaced unless YouTube already took one of its tokens; a 3 is
   * a rejection either way.
   */
  report?(token: string, verdict: "accepted" | "pending" | "rejected"): void;
  close(): Promise<void>;
}

/** The BotGuard request key for YouTube's web PO tokens. */
const REQUEST_KEY = "O43z0dpjhgX20SCx4KAo";
const HOME = "https://www.youtube.com/";

export interface PoTokenMinterOptions {
  /** Egress fetch: the home page, BotGuard's interpreter and the integrity token. */
  fetch: typeof globalThis.fetch;
  /** The browser the page pretends to be (WEB's user agent). */
  userAgent: string;
  now?: () => number;
  log?: (line: string) => void;
}

/** BotGuard's minting function: content binding in, PO token out. */
type MintFunction = (binding: Uint8Array) => Promise<Uint8Array | undefined>;

interface Minter {
  mint: (binding: string) => Promise<string>;
  window: { close(): void };
  expiresAt: number;
  /** YouTube took one of its tokens. */
  trusted: boolean;
  issued: Set<string>;
}

/**
 * Runs YouTube's own BotGuard challenge (from its home page) in JSDOM and
 * mints PO tokens with the integrity token it earns. BotGuard reads the
 * page's `ytcfg` (`window.yt.config_`): without it every token was turned
 * down (2026-12-02, naggon: status 3 on all of them; with it, status 1 on
 * the first try). About half of the minters come out turned down even so
 * (TubeHaus measured this too), so one is replaced as soon as YouTube says
 * so. The page's scripts run in JSDOM's own window, not in this process's
 * globals.
 */
export class PoTokenMinter implements PoTokenProvider {
  readonly #o: PoTokenMinterOptions;
  readonly #now: () => number;
  /** The minter tokens come from. */
  #active: Minter | undefined;
  /** A minter being made (one at a time). */
  #creating: Promise<Minter> | undefined;

  constructor(options: PoTokenMinterOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
  }

  async mintVisitor(visitorData: string): Promise<string> {
    return this.#mint(visitorData);
  }

  async mintContent(videoId: string, _visitorData?: string): Promise<string> {
    return this.#mint(videoId);
  }

  async #mint(binding: string): Promise<string> {
    const m = await this.#minter();
    const token = await m.mint(binding);
    if (m.issued.size >= 1000) m.issued.clear();
    m.issued.add(token);
    return token;
  }

  report(token: string, verdict: "accepted" | "pending" | "rejected"): void {
    const m = this.#active;
    if (!m?.issued.has(token)) return;
    if (verdict === "accepted") m.trusted = true;
    else if (verdict === "rejected" || !m.trusted) {
      this.#o.log?.(
        `po token: YouTube turned a token down (${verdict}); making a new minter`,
      );
      this.#retire(m);
    }
  }

  async close(): Promise<void> {
    const m = this.#active;
    this.#active = undefined;
    m?.window.close();
    (await this.#creating?.catch(() => undefined))?.window.close();
  }

  async #minter(): Promise<Minter> {
    const m = this.#active;
    if (m && this.#now() < m.expiresAt) return m;
    if (m) this.#retire(m);
    if (!this.#creating) {
      const creating = this.#create();
      this.#creating = creating;
      creating.then(
        (made) => {
          this.#active = made;
          this.#creating = undefined;
        },
        () => {
          this.#creating = undefined;
        },
      );
    }
    return this.#creating as Promise<Minter>;
  }

  #retire(m: Minter): void {
    if (this.#active === m) this.#active = undefined;
    // Tokens already handed out stay valid; the window only holds BotGuard.
    setTimeout(() => m.window.close(), 60_000).unref();
  }

  async #create(): Promise<Minter> {
    const { fetch, userAgent } = this.#o;
    const res = await fetch(HOME, {
      headers: {
        "user-agent": userAgent,
        "accept-language": "en-US,en;q=0.9",
        // Declines the consent page (EU addresses get it instead of the home page).
        cookie: "SOCS=CAI",
      },
    });
    if (!res.ok) throw new Error(`potoken: home page ${res.status}`);
    const html = await res.text();
    const ytcfg = homeConfig(html);
    const challenge = homeChallenge(html);

    const interpreterUrl = new URL(challenge.interpreterUrl, HOME);
    const interpreterRes = await fetch(interpreterUrl, {
      headers: { "user-agent": userAgent },
    });
    if (!interpreterRes.ok)
      throw new Error(`potoken: interpreter ${interpreterRes.status}`);
    const interpreter = await interpreterRes.text();

    const dom = new JSDOM(
      '<!DOCTYPE html><html lang="en"><head><title></title></head><body></body></html>',
      {
        url: HOME,
        referrer: HOME,
        userAgent,
        runScripts: "outside-only",
        pretendToBeVisual: true,
      },
    );
    const window = dom.window as Record<string, unknown> & {
      Uint8Array: unknown;
      eval(code: string): unknown;
      close(): void;
      HTMLCanvasElement: { prototype: { getContext: unknown } };
    };
    try {
      window.yt = { config_: ytcfg };
      // BotGuard draws on a canvas; JSDOM has none.
      window.HTMLCanvasElement.prototype.getContext = (id: string) =>
        id === "2d" ? blankCanvas2d() : null;
      window.eval(interpreter);
      const client = await BotGuardClient.create({
        program: challenge.program,
        globalName: challenge.globalName,
        globalObject: window,
      });
      const webPoSignalOutput: NonNullable<
        Parameters<BotGuardClient["snapshot"]>[0]["webPoSignalOutput"]
      > = [];
      const botguardResponse = await client.snapshot({ webPoSignalOutput });
      const integrity = await fetchShortIntegrityToken(
        fetch,
        userAgent,
        botguardResponse,
      );
      const integrityToken = integrity.integrityToken;
      const estimatedTtlSecs = integrity.estimatedTtlSecs;
      // What bgutils' WebPoMinter does, across JSDOM's realm: BotGuard's
      // functions and byte arrays belong to the window, so `instanceof`
      // checks against this process's Function and Uint8Array fail.
      const WindowBytes = window.Uint8Array as typeof Uint8Array;
      const getMinter = webPoSignalOutput[0];
      if (typeof getMinter !== "function")
        throw new Error("potoken: BotGuard gave no minter");
      const mintFunction = (await getMinter(
        WindowBytes.from(
          Buffer.from(integrityToken.replace(/\./g, "="), "base64url"),
        ),
      )) as MintFunction;
      if (typeof mintFunction !== "function")
        throw new Error("potoken: BotGuard refused the integrity token");
      const mint = async (binding: string) => {
        const out = await mintFunction(
          WindowBytes.from(new TextEncoder().encode(binding)),
        );
        if (!out?.length) throw new Error("potoken: BotGuard minted nothing");
        return Buffer.from(Array.from(out)).toString("base64url");
      };
      // Renewed at 80% of YouTube's estimate.
      const ttlMs = Math.max(60, estimatedTtlSecs ?? 3600) * 1000;
      return {
        mint,
        window,
        expiresAt: this.#now() + ttlMs * 0.8,
        trusted: false,
        issued: new Set(),
      };
    } catch (error) {
      window.close();
      throw error;
    }
  }
}

/** The page's `EVENT_ID`, which BotGuard's challenge expects in `yt.config_`. */
export function homeEventId(html: string): string | undefined {
  return /"EVENT_ID"\s*:\s*"([A-Za-z0-9_-]+)"/.exec(html)?.[1];
}

/**
 * YouTube answers GenerateIT with two integrity-token sizes as of
 * 2026-12-03; only the shorter one is accepted (the long one starts on hold
 * and gets "attestation required" minutes in). Ask again until both sizes
 * have been seen and keep the shorter; if every answer is the same size,
 * keep the first.
 */
/** GenerateIT asks per integrity-token mint (was 16; see fetchShortIntegrityToken). */
const MAX_GENERATE_IT_ASKS = 3;

export async function fetchShortIntegrityToken(
  fetch: typeof globalThis.fetch,
  userAgent: string,
  botguardResponse: string,
  timeoutMs = 25_000,
): Promise<{ integrityToken: string; estimatedTtlSecs?: number }> {
  const ask = async () => {
    recordGenerateItAsk();
    const res = await fetch(buildURL("GenerateIT", true), {
      method: "POST",
      headers: {
        "content-type": "application/json+protobuf",
        "x-goog-api-key": GOOG_API_KEY,
        "x-user-agent": "grpc-web-javascript/0.1",
        "user-agent": userAgent,
      },
      body: JSON.stringify([REQUEST_KEY, botguardResponse]),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`potoken: GenerateIT ${res.status}`);
    const [integrityToken, estimatedTtlSecs] = (await res.json()) as [
      string,
      number?,
    ];
    if (typeof integrityToken !== "string" || !integrityToken)
      throw new Error("potoken: missing integrity token");
    return {
      integrityToken,
      ...(typeof estimatedTtlSecs === "number" ? { estimatedTtlSecs } : {}),
    };
  };
  const first = await ask();
  const firstSize = integrityTokenBytes(first.integrityToken);
  if (firstSize === 0) return first;
  for (let attempt = 1; attempt < MAX_GENERATE_IT_ASKS; attempt++) {
    let next: { integrityToken: string; estimatedTtlSecs?: number };
    try {
      next = await ask();
    } catch {
      return first;
    }
    const size = integrityTokenBytes(next.integrityToken);
    if (size !== 0 && size !== firstSize)
      return size < firstSize ? next : first;
  }
  return first;
}

function integrityTokenBytes(token: string): number {
  const b64 = token.replace(/-/g, "+").replace(/_/g, "/").replace(/\./g, "=");
  return Buffer.from(b64, "base64").length;
}

/** The page config the home page sets first (`ytcfg.set({...})`). */
export function homeConfig(html: string): Record<string, unknown> {
  const match = html.match(/ytcfg\.set\(({.+?})\);/s);
  if (!match?.[1]) throw new Error("potoken: no ytcfg on the home page");
  return JSON.parse(match[1]) as Record<string, unknown>;
}

/** The BotGuard challenge the home page carries (`ytAtN({'R': '<json>'})`). */
export function homeChallenge(html: string): {
  interpreterUrl: string;
  program: string;
  globalName: string;
} {
  const match = html.match(/ytAtN\(\{'R':\s*'((?:[^'\\]|\\.)*)'/);
  if (!match?.[1])
    throw new Error("potoken: no BotGuard challenge on the home page");
  const data = JSON.parse(unescapeJsString(match[1])) as {
    bgChallenge?: {
      interpreterUrl?: {
        privateDoNotAccessOrElseTrustedResourceUrlWrappedValue?: string;
      };
      program?: string;
      globalName?: string;
    };
  };
  const bg = data.bgChallenge;
  const interpreterUrl =
    bg?.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
  if (!interpreterUrl || !bg?.program || !bg.globalName)
    throw new Error("potoken: incomplete BotGuard challenge");
  return { interpreterUrl, program: bg.program, globalName: bg.globalName };
}

/** The value of a single-quoted JS string literal's body. */
export function unescapeJsString(body: string): string {
  return body.replace(
    /\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)/g,
    (_, esc: string) => {
      if (esc[0] === "x" || esc[0] === "u")
        return String.fromCharCode(Number.parseInt(esc.slice(1), 16));
      return (
        { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0" }[
          esc
        ] ?? esc
      );
    },
  );
}

function blankCanvas2d() {
  const nothing = () => {};
  return {
    fillRect: nothing,
    clearRect: nothing,
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
    }),
    putImageData: nothing,
    createImageData: () => [],
    setTransform: nothing,
    drawImage: nothing,
    save: nothing,
    fillText: nothing,
    restore: nothing,
    beginPath: nothing,
    moveTo: nothing,
    lineTo: nothing,
    closePath: nothing,
    stroke: nothing,
    translate: nothing,
    scale: nothing,
    rotate: nothing,
    arc: nothing,
    fill: nothing,
    measureText: () => ({ width: 0 }),
    transform: nothing,
    rect: nothing,
    clip: nothing,
  };
}
