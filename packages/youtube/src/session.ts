import { randomUUID } from "node:crypto";
import { Innertube, type Player } from "youtubei.js";
import { loadPlayer } from "./decipher.ts";
import type { Egress } from "./egress.ts";
import { refusesSession, type Unplayable } from "./playability.ts";

/**
 * One coherent identity towards YouTube: visitor data and the source address
 * it was created from. Everything a session sends leaves from that address,
 * because YouTube judges a visitor and its address together.
 */
export interface YouTubeSession {
  id: string;
  visitorData: string;
  /** Source address, or undefined for the default route. */
  localAddress: string | undefined;
  fetch: typeof globalThis.fetch;
  createdAt: number;
}

/** Chooses source addresses and hears how YouTube treated them. */
export interface AddressPolicy {
  next(): string | undefined;
  /** Called when a session on `address` got a bot check. */
  flag(address: string | undefined): void;
}

/** Everything leaves from the host's default route. */
export const defaultRoute: AddressPolicy = {
  next: () => undefined,
  flag: () => {},
};

export interface SessionPoolOptions {
  egress: Egress;
  addresses?: AddressPolicy;
  /** A session is replaced after this long (default 1 h). */
  maxAgeMs?: number;
  /** Bot checks or "try again later" answers in a row before a session is replaced (default 3). */
  maxStrikes?: number;
  /**
   * Player requests one identity may make before it is replaced (default 800).
   * YouTube stops playing to one visitor identity after roughly 900 player
   * requests in an hour (TypeType measured this 2026-11-25; its budget renews
   * at 500-800), so a busy identity is swapped before it is refused.
   */
  maxPlayerCalls?: number;
  /**
   * Minimum spacing between the starts of YouTube API calls (player,
   * browse, search, comments, continuations) made on session fetches
   * (default 200 ms). Media segment fetches are not paced. 0 disables.
   */
  apiPaceMs?: number;
  log?: (line: string) => void;
  /** The player JS is reloaded after this long (default 6 h). */
  playerMaxAgeMs?: number;
  /** Creates visitor data through a session's fetch; injectable for tests. */
  createVisitorData?: (fetch: typeof globalThis.fetch) => Promise<string>;
  loadPlayer?: (fetch: typeof globalThis.fetch) => Promise<Player>;
  now?: () => number;
}

/** Whether a fetch input targets YouTube's /youtubei/* API endpoints. */
function isYouTubeApiCall(input: unknown): boolean {
  let url = "";
  if (typeof input === "string") url = input;
  else if (input instanceof URL) url = input.href;
  else if (
    input &&
    typeof input === "object" &&
    "url" in input &&
    typeof input.url === "string"
  )
    url = input.url;
  return url.includes("/youtubei/");
}

/** youtubei.js's session bootstrap (`sw.js_data`), used only for its visitor data. */
async function bootstrapVisitorData(
  fetch: typeof globalThis.fetch,
): Promise<string> {
  const yt = await Innertube.create({
    fetch,
    retrieve_player: false,
    enable_session_cache: false,
  });
  const visitorData = yt.session.context.client.visitorData;
  if (!visitorData) throw new Error("YouTube returned no visitor data");
  return visitorData;
}

/**
 * Hands out the current YouTube session and replaces it when it is too old or
 * YouTube keeps asking it to prove it is not a bot. Creation is single-flight:
 * concurrent callers share one bootstrap.
 */
export class SessionPool {
  readonly #egress: Egress;
  readonly #addresses: AddressPolicy;
  readonly #maxAgeMs: number;
  readonly #maxStrikes: number;
  readonly #maxPlayerCalls: number;
  readonly #apiPaceMs: number;
  #apiNextAt = 0;
  readonly #log: (line: string) => void;
  readonly #playerMaxAgeMs: number;
  readonly #createVisitorData: (
    fetch: typeof globalThis.fetch,
  ) => Promise<string>;
  readonly #loadPlayer: (fetch: typeof globalThis.fetch) => Promise<Player>;
  readonly #now: () => number;
  #current: Promise<YouTubeSession> | undefined;
  #currentId: string | undefined;
  #strikes = 0;
  #playerCalls = 0;
  #player: { loadedAt: number; player: Promise<Player> } | undefined;

  constructor(options: SessionPoolOptions) {
    this.#egress = options.egress;
    this.#addresses = options.addresses ?? defaultRoute;
    this.#maxAgeMs = options.maxAgeMs ?? 60 * 60_000;
    this.#maxStrikes = options.maxStrikes ?? 3;
    this.#maxPlayerCalls = options.maxPlayerCalls ?? 800;
    this.#apiPaceMs = options.apiPaceMs ?? 200;
    this.#log = options.log ?? (() => {});
    this.#playerMaxAgeMs = options.playerMaxAgeMs ?? 6 * 60 * 60_000;
    this.#createVisitorData = options.createVisitorData ?? bootstrapVisitorData;
    this.#loadPlayer = options.loadPlayer ?? loadPlayer;
    this.#now = options.now ?? Date.now;
  }

  async session(): Promise<YouTubeSession> {
    if (this.#current) {
      try {
        const session = await this.#current;
        if (this.#now() - session.createdAt < this.#maxAgeMs) return session;
      } catch {
        // the last bootstrap failed; make a new one below
      }
      this.#current = undefined;
    }
    this.#current ??= this.#create();
    return this.#current;
  }

  /** Whether `session` is still the one the pool hands out (not replaced, not too old). */
  isCurrent(session: YouTubeSession): boolean {
    return (
      session.id === this.#currentId &&
      this.#now() - session.createdAt < this.#maxAgeMs
    );
  }

  /** YouTube's player JS (signature timestamp, decipher functions), shared by all sessions. */
  async player(): Promise<Player> {
    if (
      !this.#player ||
      this.#now() - this.#player.loadedAt >= this.#playerMaxAgeMs
    ) {
      const player = this.#loadPlayer(this.#egress.fetch());
      this.#player = { loadedAt: this.#now(), player };
      player.catch(() => {
        if (this.#player?.player === player) this.#player = undefined;
      });
    }
    return this.#player.player;
  }

  /**
   * Replaces `session` now and flags its address: YouTube has made clear it
   * no longer trusts this identity (a rejected SABR attestation).
   */
  retire(session: YouTubeSession): void {
    if (session.id !== this.#currentId) return;
    this.#addresses.flag(session.localAddress);
    this.#reset();
  }

  /** Drops the current session; the next `session()` call creates a fresh one. */
  #reset(): void {
    this.#strikes = 0;
    this.#playerCalls = 0;
    this.#current = undefined;
    this.#currentId = undefined;
  }

  /** Tells the pool how YouTube answered a request made with `session`. */
  report(session: YouTubeSession, unplayable: Unplayable | null): void {
    if (session.id !== this.#currentId) return; // already replaced
    this.#playerCalls++;
    if (this.#playerCalls >= this.#maxPlayerCalls) {
      // Identity budget spent: swap before YouTube refuses it outright. The
      // address did nothing wrong, so it is not flagged.
      this.#log(
        `youtube session retired after ${this.#playerCalls} player calls (identity budget)`,
      );
      this.#reset();
      return;
    }
    // Only a played answer forgives: another client's refusal of the video
    // in between (VISIONOS before its WEB fallback) says nothing about the
    // session, and resetting there kept a bot-checked session forever.
    if (unplayable === null) {
      this.#strikes = 0;
      return;
    }
    if (!refusesSession(unplayable)) return;
    this.#strikes++;
    if (this.#strikes < this.#maxStrikes) return;
    this.#addresses.flag(session.localAddress);
    this.#reset();
  }

  /** Reserves the next API-call slot, `apiPaceMs` after the previous one. */
  async #paceApi(): Promise<void> {
    if (!this.#apiPaceMs) return;
    const now = Date.now();
    const slot = Math.max(now, this.#apiNextAt);
    this.#apiNextAt = slot + this.#apiPaceMs;
    const wait = slot - now;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }

  /**
   * The session's fetch: YouTube API calls (/youtubei/*: player, browse,
   * search, comments, continuations) are spaced out pool-wide, so bursts
   * from any door — channel scrolling, hover previews, catalogue batches —
   * reach YouTube one at a time. Media and playlist fetches pass through.
   */
  #pacedFetch(localAddress: string | undefined): typeof globalThis.fetch {
    const raw = this.#egress.fetch(localAddress);
    return async (input, init) => {
      if (isYouTubeApiCall(input)) await this.#paceApi();
      return raw(input, init);
    };
  }

  async #create(): Promise<YouTubeSession> {
    const localAddress = this.#addresses.next();
    const fetch = this.#pacedFetch(localAddress);
    const visitorData = await this.#createVisitorData(fetch);
    const session = {
      id: randomUUID(),
      visitorData,
      localAddress,
      fetch,
      createdAt: this.#now(),
    };
    this.#currentId = session.id;
    this.#strikes = 0;
    this.#playerCalls = 0;
    return session;
  }
}
