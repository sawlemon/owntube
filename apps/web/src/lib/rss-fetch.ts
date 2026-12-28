import { logger } from "@/lib/logger";

/**
 * YouTube's feed endpoint answers 429/503 when an address has asked it too
 * often (a whole subscription list asking at once, then re-asking every
 * cycle). Keep hammering it and the limit stays. Pause all feed reads for an
 * escalating window instead; the stale cache still answers callers.
 */
const FIRST_BACKOFF_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;

let blockedUntil = 0;
let backoffMs = 0;

const RSS_HEADERS = {
  accept: "application/atom+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
};

export function rssBackoffActive(): boolean {
  return Date.now() < blockedUntil;
}

export function resetRssBackoff(): void {
  blockedUntil = 0;
  backoffMs = 0;
}

function noteRssStatus(status: number): void {
  if (status === 429 || status === 503) {
    backoffMs =
      backoffMs === 0
        ? FIRST_BACKOFF_MS
        : Math.min(MAX_BACKOFF_MS, backoffMs * 2);
    blockedUntil = Date.now() + backoffMs;
    logger.warn("rss_fetch.backoff", {
      status,
      seconds: Math.round(backoffMs / 1000),
    });
    return;
  }
  if (status < 500) {
    if (blockedUntil !== 0) logger.info("rss_fetch.backoff_cleared");
    blockedUntil = 0;
    backoffMs = 0;
  }
}

/**
 * One live YouTube RSS/Atom read, or undefined when the feed endpoint is in
 * backoff or the request failed. Responses are always handed back so callers
 * can parse XML or inspect 404.
 */
export async function fetchYouTubeRss(
  url: string,
  timeoutMs = 8000,
): Promise<Response | undefined> {
  if (rssBackoffActive()) return undefined;
  try {
    const resp = await fetch(url, {
      headers: RSS_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    noteRssStatus(resp.status);
    return resp;
  } catch {
    return undefined;
  }
}
