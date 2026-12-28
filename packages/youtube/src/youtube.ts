import { Innertube, Log } from "youtubei.js";
import { withKidsAge } from "./browse/kids.ts";
import { type ClientIdentity, VISIONOS, WEB } from "./clients.ts";
import {
  type RequestPriority,
  recordPlayed,
  recordPlayerCall,
  recordPoTokenFailure,
  recordRefusal,
  recordServerCooldown,
  recordWall,
} from "./metrics.ts";
import { refusesSession, type Unplayable } from "./playability.ts";
import { PlayerHttpError, type PlayerResult, requestPlayer } from "./player.ts";
import type { PoTokenProvider } from "./potoken.ts";
import type { SessionPool, YouTubeSession } from "./session.ts";

export interface YouTubeOptions {
  /**
   * Mints the content-bound PO token WEB's player request carries. Without
   * one, a WEB player request from a distrusted address is refused ("try
   * again later", a bot check) where a browser's would not be.
   */
  poTokens?: PoTokenProvider;
  log?: (line: string) => void;
  now?: () => number;
  /**
   * Minimum spacing between the starts of upstream player requests
   * (default 150 ms). Bursts of simultaneous asks are what make an address
   * look like a bot; like TypeType's single-flight sessions, asks are
   * spread out instead. Same-video callers still share one ask.
   */
  paceMs?: number;
  /**
   * Pre-validate each new session identity with one player request before
   * a real ask uses it (default false: validation burns unrelated `/player`
   * probes, so it is opt-in and capped at one draw). Tests that script exact
   * ask sequences keep this off.
   */
  validateIdentity?: boolean;
  /** Cooldown after an HTTP 429 without Retry-After (default 60 s). */
  serverCooldownMs?: number;
}

type Playable = PlayerResult & { session: YouTubeSession };

interface Answer {
  at: number;
  answer: Promise<Playable>;
  /** Set once YouTube has answered. */
  settled?: Playable;
}

/** How long a video's answer is handed out again instead of asking YouTube. */
const REUSE = {
  /** A playable VOD: its stream URLs last ~6 h, a playback session ≤ 5 h. */
  played: 10 * 60_000,
  /** A live stream's manifest moves on; only concurrent viewers share it. */
  live: 30_000,
  /** A refusal (removed, members-only, a bot check): asked again after this. */
  refused: 90_000,
  /**
   * A forced re-ask (`fresh` / `reloadToken`: revoked URLs, SABR reload) for
   * the same video at most this often. A player that re-resolves on every
   * error otherwise turns one bad minute into a stream of fresh asks that
   * keeps the wall up for everyone; inside the window the kept answer
   * stands. The first forced ask after a played answer is still immediate
   * when the kept answer is no longer reusable.
   */
  freshCooldown: 45_000,
  /**
   * A bot check / sign-in wall for one video while its session is current:
   * re-asking the same video seconds later only deepens the wall. (Was:
   * never reused, so every reload and SABR refresh re-asked at once.)
   */
  sessionRefused: 60_000,
};

/**
 * After this many session refusals in a row (bot checks, "try again later"),
 * nothing is asked for a while: retrying a wall only deepens it. The pause
 * doubles with each refusal after it, and a played answer ends it.
 */
const WALL = { strikes: 3, firstMs: 120_000, maxMs: 15 * 60_000 };

/** Visitor identities one ask may draw for transient "try again later" refusals. */
const MAX_IDENTITIES = 3;

/** Validation probes per identity check; unrelated `/player` traffic is kept to one. */
const MAX_VALIDATION_DRAWS = 1;

/** Default cooldown for an upstream HTTP 429 without Retry-After. */
const SERVER_COOLDOWN_DEFAULT_MS = 60_000;

/** A reliably playable video used to test whether an identity is on hold. */
const VALIDATION_VIDEO_ID = "dQw4w9WgXcQ";

/** A bot check or sign-in wall is an explicit refusal: do not retry identities. */
function isExplicitRefusal(u: Unplayable | null): boolean {
  return u?.kind === "bot-check" || u?.kind === "login-required";
}

/**
 * Keep youtubei.js to errors. Its parser warns, with the whole node dumped, on
 * every renderer YouTube ships ahead of the library (ButtonView where it
 * expects Button, …); the parsed results are unaffected.
 */
export function quietYouTubeJsLogs(): void {
  Log.setLevel(Log.Level.ERROR);
}

/**
 * OwnTube's entry point to YouTube's player API. Requests go out on the pool's
 * current session, and every answer is reported back so the pool can replace
 * a session YouTube has started to distrust.
 */
export class YouTube {
  readonly #pool: SessionPool;
  readonly #poTokens: PoTokenProvider | undefined;
  readonly #log: (line: string) => void;
  readonly #now: () => number;
  readonly #paceMs: number;
  readonly #validateIdentity: boolean;
  readonly #serverCooldownMs: number;
  #nextAskAt = 0;
  /** Session id that last passed identity validation (or played a video). */
  #validatedSessionId: string | undefined;
  #innertube: { sessionId: string; yt: Promise<Innertube> } | undefined;
  /**
   * New upstream asks are serialized through this chain (see `playable`).
   * Interactive asks (a viewer opening a video) jump ahead of background
   * ones (hover previews, prefetch): a second viewer must not queue behind
   * a warm-cache batch, so background tasks are chained off a tail that
   * interactive asks replace rather than append to.
   */
  #askChain: Promise<unknown> = Promise.resolve();
  /** The interactive lane's tail; new interactive asks start after it. */
  #interactiveTail: Promise<unknown> = Promise.resolve();
  /** videoId → its latest answer (or the request for it), shared by every caller. */
  readonly #answers = new Map<string, Answer>();
  /** Last time a `fresh`/`reloadToken` ask started per video (see `REUSE`). */
  readonly #lastFreshAt = new Map<string, number>();
  #wall: {
    strikes: number;
    pauseMs: number;
    until: number;
    answer: Playable | undefined;
  } = { strikes: 0, pauseMs: WALL.firstMs, until: 0, answer: undefined };
  /**
   * A server-directed pause (HTTP 429 / Retry-After). Unlike the bot-check
   * wall this holds every ask, interactive included, until the deadline;
   * cached reusable answers still serve because they cost no upstream ask.
   */
  #serverCooldown: { until: number; answer: Playable } | undefined;

  constructor(pool: SessionPool, options: YouTubeOptions = {}) {
    this.#pool = pool;
    this.#poTokens = options.poTokens;
    this.#log = options.log ?? (() => {});
    this.#now = options.now ?? Date.now;
    this.#paceMs = options.paceMs ?? 150;
    this.#validateIdentity = options.validateIdentity ?? false;
    this.#serverCooldownMs =
      options.serverCooldownMs ?? SERVER_COOLDOWN_DEFAULT_MS;
  }

  /** Reserves the next player-request slot, `paceMs` after the previous one. */
  async #pace(): Promise<void> {
    if (!this.#paceMs) return;
    const now = this.#now();
    const slot = Math.max(now, this.#nextAskAt);
    this.#nextAskAt = slot + this.#paceMs;
    const wait = slot - now;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }

  /**
   * A video's player response as `identity`. VISIONOS is the default: on
   * 2026-11-26 it was the one client that, without a PO token, gave the full
   * ladder with every dubbed track, captions and live HLS, and whose
   * byte-range URLs were not revoked during playback.
   */
  async player(
    videoId: string,
    identity: ClientIdentity = VISIONOS,
    options: {
      reloadToken?: string;
      poToken?: string;
      priority?: RequestPriority;
      validation?: boolean;
    } = {},
  ): Promise<PlayerResult & { session: YouTubeSession }> {
    await this.#pace();
    const session = await this.#pool.session();
    const player = identity.deciphers ? await this.#pool.player() : undefined;
    const { poToken: givenPoToken, priority, validation, ...rest } = options;
    const poToken =
      givenPoToken ??
      (identity.name === WEB.name
        ? await this.#playerPoToken(videoId, session.visitorData)
        : undefined);
    recordPlayerCall(priority, validation === true);
    const result = await requestPlayer(
      {
        ...rest,
        videoId,
        identity,
        visitorData: session.visitorData,
        player,
        ...(poToken ? { poToken } : {}),
      },
      session.fetch,
    );
    this.#pool.report(session, result.unplayable);
    // Stream URLs are bound to the session's address: fetch them with `session.fetch`.
    return { ...result, session };
  }

  /**
   * A video's player response from the first client that will play it:
   * VISIONOS, then WEB. VISIONOS (like ANDROID_VR) refuses some videos
   * outright, "made for kids" ones among them ("This video is not available",
   * seen 2026-11-26), which WEB plays; its VOD formats are SABR-only, so a
   * session on WEB streams over SABR. Members-only, age and bot answers are
   * the same for every client and end the search.
   *
   * When WEB refuses too, its answer stands if it is about this session (a
   * bot check, a sign-in): that is why the video won't play, and it is what
   * the gateway must not cache. VISIONOS's "not available" would hide it.
   *
   * Every caller shares one answer per video: the watch page's details and
   * its playback session ask for the same video within seconds, and so do
   * concurrent viewers. A played answer is handed out again for 10 min (a
   * live one for 30 s), a refusal of the video for 90 s, while its session is
   * still in use; `fresh` (new stream URLs) and `reloadToken` re-ask, at
   * most once per `REUSE.freshCooldown` per video. While YouTube keeps
   * refusing OwnTube itself, asking pauses (`WALL`) and the last refusal is
   * the answer. A refusal of the session is asked again on fresh sessions
   * (up to `MAX_IDENTITIES`) before it counts (see `#ask`).
   *
   * `priority: "interactive"` (a viewer opening a video) jumps ahead of
   * background asks (hover previews, prefetch) still queued in the chain,
   * so a second viewer is never stuck behind a shelf's worth of previews.
   */
  async playable(
    videoId: string,
    options: {
      reloadToken?: string;
      fresh?: boolean;
      priority?: "interactive" | "background";
    } = {},
  ): Promise<Playable> {
    const { reloadToken, fresh } = options;
    const priority: RequestPriority =
      options.priority === "interactive" ? "interactive" : "background";
    const kept = this.#answers.get(videoId);
    if (kept && !fresh && !reloadToken) {
      if (!kept.settled) return kept.answer; // being asked: share it
      // A still-usable answer (played, or a recent refusal) is served even
      // while the wall is up: it costs no upstream ask.
      if (this.#reusable(kept.settled, this.#now() - kept.at))
        return kept.settled;
    }
    if ((fresh || reloadToken) && kept?.settled) {
      // A settled answer still inside its reuse window stands over a forced
      // re-ask: the URLs are fresh enough, and re-asking is what trips the
      // wall. Once a forced ask has run, further ones cool down.
      const lastFresh = this.#lastFreshAt.get(videoId);
      const reusable = this.#reusable(kept.settled, this.#now() - kept.at);
      if (
        reusable ||
        (lastFresh !== undefined &&
          this.#now() - lastFresh < REUSE.freshCooldown)
      )
        return kept.settled;
      this.#lastFreshAt.set(videoId, this.#now());
    }
    // A server-directed cooldown (HTTP 429 / Retry-After) holds every ask,
    // interactive included, until its deadline. Cached reusable answers were
    // returned above and still serve; nothing else goes upstream.
    const paused = this.#serverCooldownAnswer();
    if (paused) return paused;
    // A wall stops background asks (list metadata, previews, fresh URL
    // renewals). A viewer who clicked a video is interactive: still try, or
    // a wall raised by background traffic locks the viewer out of playback.
    const wall = this.#wall;
    if (priority !== "interactive" && wall.answer && this.#now() < wall.until)
      return wall.answer;
    // New asks run one at a time. Concurrent callers for different videos
    // (shelf hover previews, rapid clicks, refreshes) otherwise land on
    // YouTube together, trip the wall in one burst, and each also spends
    // its fresh-session retry. Queued behind the mutex, an ask rechecks
    // the wall first and asks nothing while it stands. Interactive asks
    // chain off the interactive tail, which background asks do not extend:
    // they run after whatever interactive work is already queued, never
    // ahead of a viewer who clicked later.
    let fromWall = false;
    let synthetic = false;
    const run = async (): Promise<Playable> => {
      const activeCooldown = this.#serverCooldownAnswer();
      if (activeCooldown) {
        fromWall = true;
        synthetic = true;
        return activeCooldown;
      }
      const current = this.#wall;
      if (
        priority !== "interactive" &&
        current.answer &&
        this.#now() < current.until
      ) {
        fromWall = true;
        return current.answer;
      }
      try {
        return await this.#ask(
          videoId,
          reloadToken ? { reloadToken } : {},
          priority,
        );
      } catch (error) {
        if (error instanceof PlayerHttpError) {
          const refusal = await this.#openServerCooldown(error);
          if (refusal) {
            fromWall = true;
            synthetic = true;
            return refusal;
          }
        }
        throw error;
      }
    };
    let answer: Promise<Playable>;
    if (priority === "interactive") {
      answer = this.#interactiveTail.then(run, run);
      this.#interactiveTail = answer.catch(() => {});
      this.#askChain = this.#interactiveTail;
    } else {
      answer = this.#askChain.then(run, run);
      this.#askChain = answer.catch(() => {});
    }
    const entry: Answer = { at: this.#now(), answer };
    this.#answers.set(videoId, entry);
    this.#sweepAnswers();
    try {
      entry.settled = await entry.answer;
    } catch (error) {
      if (this.#answers.get(videoId) === entry) this.#answers.delete(videoId);
      throw error;
    }
    // A cooldown refusal must stand only until the server deadline: do not
    // keep it as this video's reusable answer.
    if (synthetic && this.#answers.get(videoId) === entry)
      this.#answers.delete(videoId);
    // An answer handed out by the wall asked nothing upstream, so it must
    // not count as a fresh refusal (that would extend the pause for free).
    if (!fromWall) this.#heard(entry.settled);
    return entry.settled;
  }

  /**
   * `#askOnce`, and again on fresh sessions only for a transient
   * "try again later" session refusal, up to `MAX_IDENTITIES` identities.
   * An explicit bot check or sign-in wall is an answer about this client,
   * not a held identity: retrying it on fresh identities just multiplies
   * `/player` asks, so it is returned at once and counted against the wall
   * by `#heard`. Each refused identity is retired, including the last, so
   * the next ask starts from an untested one instead of a known-refused one.
   */
  async #ask(
    videoId: string,
    options: { reloadToken?: string },
    priority: RequestPriority,
  ): Promise<Playable> {
    await this.#ensureIdentity();
    let answer = await this.#askOnce(videoId, options, priority);
    for (
      let attempt = 1;
      attempt < MAX_IDENTITIES &&
      refusesSession(answer.unplayable) &&
      !isExplicitRefusal(answer.unplayable);
      attempt++
    ) {
      this.#log(
        `youtube refused session for ${videoId} (${answer.unplayable?.reason}); asking again on a new session`,
      );
      this.#pool.retire(answer.session);
      answer = await this.#askOnce(videoId, options, priority);
    }
    if (refusesSession(answer.unplayable)) this.#pool.retire(answer.session);
    if (answer.unplayable === null)
      this.#validatedSessionId = answer.session.id;
    return answer;
  }

  /**
   * Opt-in identity validation: at most one probe for a reliably playable
   * video before a real ask uses a new identity. A session refusal retires
   * that identity and lets the ask proceed with the next draw; any other
   * answer — played, or refused about the video — accepts the identity.
   * Runs inside the serialized ask chain, so draws are paced like asks.
   */
  async #ensureIdentity(): Promise<void> {
    if (!this.#validateIdentity) return;
    for (let draw = 0; draw < MAX_VALIDATION_DRAWS; draw++) {
      const session = await this.#pool.session();
      if (session.id === this.#validatedSessionId) return;
      const check = await this.player(VALIDATION_VIDEO_ID, VISIONOS, {
        validation: true,
      });
      if (!refusesSession(check.unplayable)) {
        this.#validatedSessionId = check.session.id;
        return;
      }
      this.#log(
        `youtube identity refused on validation (${check.unplayable?.reason}); drawing another`,
      );
      this.#pool.retire(check.session);
    }
  }

  async #askOnce(
    videoId: string,
    options: { reloadToken?: string },
    priority: RequestPriority,
  ): Promise<Playable> {
    const first = await this.player(videoId, VISIONOS, {
      ...options,
      priority,
    });
    const firstKind = first.unplayable?.kind;
    // VISIONOS is preferred (no PO token). Fall back to WEB when VISIONOS
    // refuses the video, or when it hits a bot check and we can attach a
    // BotGuard PO token (VISIONOS cannot carry one).
    const botCheck =
      firstKind === "bot-check" || firstKind === "login-required";
    const shouldFallback =
      firstKind === "unplayable" ||
      firstKind === "unavailable" ||
      (botCheck && Boolean(this.#poTokens));
    if (!firstKind || !shouldFallback) return first;
    const fallback = await this.player(videoId, WEB, {
      ...options,
      priority,
    });
    const kind = fallback.unplayable?.kind;
    if (!kind || kind === "bot-check" || kind === "login-required")
      return fallback;
    return first;
  }

  /** The active server-directed cooldown's refusal, if its deadline is still ahead. */
  #serverCooldownAnswer(): Playable | undefined {
    const cooldown = this.#serverCooldown;
    if (!cooldown) return undefined;
    if (this.#now() < cooldown.until) return cooldown.answer;
    this.#serverCooldown = undefined;
    return undefined;
  }

  /**
   * Turns an upstream HTTP 429 (or any response with Retry-After) into a
   * shared, deadline-bound refusal: every ask waits until the deadline, and
   * later asks reuse this refusal without touching the network.
   */
  async #openServerCooldown(
    error: PlayerHttpError,
  ): Promise<Playable | undefined> {
    if (error.status !== 429 && error.retryAfterMs === undefined)
      return undefined;
    const waitMs =
      error.retryAfterMs ??
      (error.status === 429 ? this.#serverCooldownMs : undefined);
    if (waitMs === undefined) return undefined;
    const until = this.#now() + Math.max(0, waitMs);
    const existing = this.#serverCooldown;
    if (existing && existing.until >= until) return existing.answer;
    let session: YouTubeSession;
    try {
      session = await this.#pool.session();
    } catch {
      return undefined;
    }
    const reason =
      error.status === 429
        ? "YouTube rate limited OwnTube (HTTP 429); try again later."
        : `YouTube refused OwnTube (HTTP ${error.status}, Retry-After); try again later.`;
    const unplayable: Unplayable = { kind: "unplayable", reason };
    const answer: Playable = {
      identity: VISIONOS,
      raw: { playabilityStatus: { status: "UNPLAYABLE", reason } },
      unplayable,
      formats: [],
      session,
    };
    this.#serverCooldown = { until, answer };
    recordServerCooldown(until);
    recordRefusal(unplayable);
    this.#log(
      `youtube HTTP ${error.status}; not asking for ${Math.round(Math.max(0, waitMs) / 1000)} s`,
    );
    return answer;
  }

  /** Whether a kept answer can be handed out again: young enough, and its session still in use. */
  #reusable(answer: Playable, age: number): boolean {
    // No session-currency condition: the pool rotates sessions on strikes,
    // and requiring currency made every rotation licence a re-ask of the
    // same refused videos on the new identity.
    if (refusesSession(answer.unplayable)) return age < REUSE.sessionRefused;
    if (!this.#pool.isCurrent(answer.session)) return false;
    const details = answer.raw.videoDetails;
    const limit = answer.unplayable
      ? REUSE.refused
      : details?.isLive || details?.isPostLiveDvr
        ? REUSE.live
        : REUSE.played;
    return age < limit;
  }

  /** Counts session refusals in a row; enough of them pause asking (see `WALL`). */
  #heard(answer: Playable): void {
    const wall = this.#wall;
    if (answer.unplayable === null) {
      recordPlayed(this.#now());
      recordWall(0);
      // One played answer ends the pause, but only halves the next one: a
      // wall that one lucky video clears completely invites hammering until
      // the next 120 s pause, forever.
      this.#wall = {
        strikes: 0,
        pauseMs: Math.max(WALL.firstMs, Math.floor(wall.pauseMs / 2)),
        until: 0,
        answer: undefined,
      };
      return;
    }
    recordRefusal(answer.unplayable);
    if (!refusesSession(answer.unplayable)) return;
    wall.strikes++;
    if (wall.strikes < WALL.strikes) return;
    wall.until = this.#now() + wall.pauseMs;
    recordWall(wall.until);
    // Handed out for other videos too: only the refusal, nothing of this video.
    wall.answer = {
      ...answer,
      raw: { playabilityStatus: answer.raw.playabilityStatus },
    };
    this.#log(
      `youtube refuses OwnTube (${answer.unplayable.reason}); not asking for ${Math.round(wall.pauseMs / 1000)} s`,
    );
    wall.pauseMs = Math.min(wall.pauseMs * 2, WALL.maxMs);
    // The next refusal after the pause starts the next, longer pause at once.
    wall.strikes = WALL.strikes - 1;
  }

  /** Forgets answers no one can reuse any more, so the map stays small. */
  #sweepAnswers(): void {
    if (this.#answers.size < 1_000) return;
    const now = this.#now();
    for (const [id, entry] of this.#answers)
      if (now - entry.at >= REUSE.played) this.#answers.delete(id);
    for (const [id, at] of this.#lastFreshAt)
      if (now - at >= REUSE.freshCooldown) this.#lastFreshAt.delete(id);
  }

  /** WEB's player PO token, bound to the visitor identity (not the video). */
  async #playerPoToken(
    videoId: string,
    visitorData: string,
  ): Promise<string | undefined> {
    if (!this.#poTokens) return undefined;
    try {
      return await this.#poTokens.mintVisitor(visitorData);
    } catch (error) {
      recordPoTokenFailure();
      this.#log(`po token for ${videoId} failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /**
   * youtubei.js on the current YouTube session (its address and visitor
   * data), for the catalogue; replaced when the pool replaces the session.
   */
  async innertube(): Promise<Innertube> {
    // Catalogue, music and kids reads are NOT blocked by the player wall:
    // measured live (2026-12-21) search/browse kept answering while player
    // asks were refused for one identity, so failing them fast only broke
    // search for no gain. They are paced at the pool's fetch instead, and
    // the gateway serves stale cache entries when YouTube does refuse.
    const session = await this.#pool.session();
    if (this.#innertube?.sessionId !== session.id) {
      const yt = Innertube.create({
        // Kids requests choose their age level (browse/kids.ts).
        fetch: withKidsAge(session.fetch),
        visitor_data: session.visitorData,
        retrieve_player: false,
        enable_session_cache: false,
        lang: "en",
      });
      this.#innertube = { sessionId: session.id, yt };
      yt.catch(() => {
        if (this.#innertube?.yt === yt) this.#innertube = undefined;
      });
    }
    return this.#innertube.yt;
  }

  /** Gives up on a YouTube session (see `SessionPool.retire`). */
  retire(session: YouTubeSession): void {
    this.#pool.retire(session);
  }
}
