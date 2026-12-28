import { logger } from "@/lib/logger";

/**
 * YouTube's feed endpoint answers 429/503 when an address has asked it too
 * often (a whole subscription list asking at once, then re-asking every
 * cycle). Keep hammering it and the limit stays. Pause all feed reads for an
 * escalating window instead; the stale cache still answers callers.
 *
 * All youtube.com feed reads (channel uploads RSS and long-form UULF
 * playlists) share one admission queue: at most `OWNTUBE_RSS_MAX_CONCURRENT`
 * (default 1) requests in flight, starts paced by `OWNTUBE_RSS_PACE_MS`
 * (default 300 ms). While a cooldown is active or a recovery probe is in
 * flight, queued callers are resolved immediately with `undefined` so they can
 * serve stale cache rows instead of piling up.
 */
const FIRST_BACKOFF_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;

/** Honor upstream `Retry-After` within bounds: at least 30 s, at most 1 h. */
const MIN_RETRY_AFTER_MS = 30_000;

const DEFAULT_MAX_CONCURRENT = 1;
const DEFAULT_PACE_MS = 300;

let blockedUntil = 0;
let backoffMs = 0;
/**
 * Monotonic generation, bumped whenever a cooldown starts/extends (and by a
 * test reset). A request captures it when admitted; a late response from an
 * older generation can neither clear nor escalate the current cooldown.
 */
let cooldownEpoch = 0;

const RSS_HEADERS = {
  accept: "application/atom+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
};

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  min: number,
): number {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

function maxConcurrent(): number {
  return parsePositiveInt(
    process.env.OWNTUBE_RSS_MAX_CONCURRENT,
    DEFAULT_MAX_CONCURRENT,
    1,
  );
}

function paceMs(): number {
  return parsePositiveInt(process.env.OWNTUBE_RSS_PACE_MS, DEFAULT_PACE_MS, 0);
}

export function rssBackoffActive(): boolean {
  return Date.now() < blockedUntil;
}

/** Parse `Retry-After` (delta-seconds or HTTP-date) into milliseconds. */
function parseRetryAfterMs(
  header: string | null | undefined,
  nowMs: number,
): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) return null;
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isNaN(dateMs)) return null;
  return dateMs - nowMs;
}

type QueueEntry = {
  url: string;
  timeoutMs: number;
  resolve: (response: Response | undefined) => void;
};

const queue: QueueEntry[] = [];
let activeCount = 0;
let lastStartAt = Number.NEGATIVE_INFINITY;
let paceTimer: ReturnType<typeof setTimeout> | null = null;

// After a cooldown expires, exactly one probe is admitted. Only its success
// clears the backoff; another 429/503 extends it.
let probeInFlight = false;
let probeEpoch = -1;

function clearPaceTimer(): void {
  if (paceTimer !== null) {
    clearTimeout(paceTimer);
    paceTimer = null;
  }
}

function drainQueue(): void {
  clearPaceTimer();
  while (queue.length > 0) {
    queue.shift()?.resolve(undefined);
  }
}

function schedulePump(delayMs: number): void {
  if (paceTimer !== null) return;
  paceTimer = setTimeout(() => {
    paceTimer = null;
    pump();
  }, delayMs);
  (paceTimer as { unref?: () => void }).unref?.();
}

function noteRssStatus(
  status: number,
  retryAfterHeader: string | null,
  requestEpoch: number,
): void {
  if (status === 429 || status === 503) {
    // Ignore a late 429/503 from a request admitted before the current
    // cooldown already began (or before a test reset): it must neither double
    // the ladder nor replace Retry-After of the newer cooldown.
    if (requestEpoch < cooldownEpoch) return;
    backoffMs =
      backoffMs === 0
        ? FIRST_BACKOFF_MS
        : Math.min(MAX_BACKOFF_MS, backoffMs * 2);
    cooldownEpoch += 1;
    const now = Date.now();
    const retryAfterMs = parseRetryAfterMs(retryAfterHeader, now);
    const delayMs =
      retryAfterMs !== null
        ? Math.min(MAX_BACKOFF_MS, Math.max(MIN_RETRY_AFTER_MS, retryAfterMs))
        : backoffMs;
    blockedUntil = now + delayMs;
    probeInFlight = false;
    probeEpoch = -1;
    drainQueue();
    logger.warn("rss_fetch.backoff", {
      status,
      seconds: Math.round(delayMs / 1000),
    });
    return;
  }
  if (status < 500) {
    // A success (including 404) only clears a cooldown when this request
    // started after that cooldown began. A late success from an older request
    // leaves the active cooldown untouched.
    if (requestEpoch < cooldownEpoch) return;
    if (blockedUntil !== 0 || backoffMs !== 0) {
      logger.info("rss_fetch.backoff_cleared");
    }
    blockedUntil = 0;
    backoffMs = 0;
    probeInFlight = false;
    probeEpoch = -1;
  }
}

async function executeRequest(
  entry: QueueEntry,
  startEpoch: number,
  isProbe: boolean,
): Promise<void> {
  let resp: Response | undefined;
  try {
    resp = await fetch(entry.url, {
      headers: RSS_HEADERS,
      signal: AbortSignal.timeout(entry.timeoutMs),
      cache: "no-store",
    });
  } catch {
    resp = undefined;
  }
  if (resp) {
    noteRssStatus(resp.status, resp.headers.get("retry-after"), startEpoch);
  }
  activeCount = Math.max(0, activeCount - 1);
  if (isProbe && probeEpoch === startEpoch) {
    probeInFlight = false;
  }
  if (rssBackoffActive()) drainQueue();
  entry.resolve(resp);
  pump();
}

function pump(): void {
  if (queue.length === 0) return;
  if (rssBackoffActive()) {
    drainQueue();
    return;
  }
  const limit = maxConcurrent();
  if (activeCount >= limit) return;
  const recovery = backoffMs > 0;
  if (recovery && (probeInFlight || activeCount > 0)) return;
  const pace = paceMs();

  while (activeCount < limit && queue.length > 0) {
    if (rssBackoffActive()) {
      drainQueue();
      return;
    }
    if (recovery && (probeInFlight || activeCount > 0)) return;
    const now = Date.now();
    const wait = Math.max(0, lastStartAt + pace - now);
    if (wait > 0) {
      schedulePump(wait);
      return;
    }
    const entry = queue.shift();
    if (!entry) return;
    activeCount += 1;
    lastStartAt = now;
    const startEpoch = cooldownEpoch;
    const isProbe = recovery;
    if (isProbe) {
      probeInFlight = true;
      probeEpoch = startEpoch;
    }
    void executeRequest(entry, startEpoch, isProbe);
    // Only one recovery probe until it settles.
    if (isProbe) return;
    // Never start a second request in the same instant when pacing is on;
    // the timer wakes us for the next paced start.
    if (pace > 0) {
      if (queue.length > 0) schedulePump(pace);
      return;
    }
  }
}

export function resetRssBackoff(): void {
  blockedUntil = 0;
  backoffMs = 0;
  cooldownEpoch += 1;
  probeInFlight = false;
  probeEpoch = -1;
  drainQueue();
  lastStartAt = Number.NEGATIVE_INFINITY;
}

/**
 * One live YouTube RSS/Atom read, admitted through the shared paced queue, or
 * undefined when the feed endpoint is in backoff, the wait was drained, or the
 * request failed. Responses are always handed back so callers can parse XML or
 * inspect 404.
 */
export function fetchYouTubeRss(
  url: string,
  timeoutMs = 8000,
): Promise<Response | undefined> {
  if (rssBackoffActive()) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    queue.push({ url, timeoutMs, resolve });
    pump();
  });
}
