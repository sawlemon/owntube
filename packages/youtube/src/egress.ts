import { isIP } from "node:net";
import { Agent, type Dispatcher, ProxyAgent } from "undici";

/**
 * The single way out to YouTube. Every request the gateway sends goes through
 * an `Egress`, so the source address, proxy and timeouts are decided in one
 * place. Callers keep `redirect` and `signal` (they are passed through, not
 * dropped).
 */
export interface Egress {
  /** `fetch` that leaves from `localAddress` (or the default route when omitted). */
  fetch(localAddress?: string): typeof globalThis.fetch;
  close(): Promise<void>;
}

export interface EgressOptions {
  /** `http://host:port` of an outbound proxy; local addresses are then ignored. */
  proxyUrl?: string;
  /** Idle-body timeout per request. */
  timeoutMs?: number;
  /**
   * TCP connect timeout per attempt. A dropped SYN should give up early enough
   * to retry a fresh connection inside the caller's request budget.
   */
  connectTimeoutMs?: number;
  /**
   * Delays between retries when a request fails before any response arrives
   * (connect timeout, reset or closed socket). Defaults to [200, 500, 1000],
   * so four attempts in total.
   */
  retryDelaysMs?: readonly number[];
  /** Agents (one per local address) kept for reuse before the least recently used is closed. */
  maxAgents?: number;
}

/**
 * Room for YouTube's response headers. undici stops at 16 KiB; since
 * 2026-12 youtube.com's pages carry a 13 KB `connection-allowlist-report-only`
 * header (about 18.5 KB in all), and session starts failed with
 * `UND_ERR_HEADERS_OVERFLOW`.
 */
const MAX_HEADER_SIZE = 256 * 1024;
const DEFAULT_CONNECT_TIMEOUT_MS = 3_500;
const DEFAULT_RETRY_DELAYS_MS = [200, 500, 1000] as const;

/** Transport failures where no response could have been received yet. */
const TRANSIENT_CODES = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
  "UND_ERR_CLOSED",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
  "ENOTFOUND",
]);

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

/** Whether an error happened before the server answered and is worth another try. */
export function isTransientFetchError(error: unknown, depth = 0): boolean {
  if (depth > 4 || !error || typeof error !== "object") return false;
  const code = errorCode(error);
  if (code && TRANSIENT_CODES.has(code)) return true;
  const aggregate = error as { errors?: unknown };
  if (
    Array.isArray(aggregate.errors) &&
    aggregate.errors.some((e) => isTransientFetchError(e, depth + 1))
  )
    return true;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && cause !== error && isTransientFetchError(cause, depth + 1))
    return true;
  return false;
}

/** A request body can be sent again only if it is not a one-shot stream. */
function replayableBody(
  input: unknown,
  init: RequestInit | undefined,
): boolean {
  if (typeof ReadableStream !== "undefined") {
    if (init?.body instanceof ReadableStream) return false;
    if (input instanceof Request && input.body !== null) return false;
  }
  return true;
}

export function createEgress(options: EgressOptions = {}): Egress {
  const timeout = options.timeoutMs ?? 15_000;
  const connectTimeout =
    options.connectTimeoutMs ?? Math.min(timeout, DEFAULT_CONNECT_TIMEOUT_MS);
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const maxAgents = options.maxAgents ?? 64;
  const proxy = options.proxyUrl
    ? new ProxyAgent({
        uri: options.proxyUrl,
        connectTimeout,
        bodyTimeout: timeout,
        headersTimeout: timeout,
        maxHeaderSize: MAX_HEADER_SIZE,
      })
    : undefined;
  // Insertion order doubles as recency: a hit is re-inserted at the end.
  const agents = new Map<string, Agent>();

  function dispatcherFor(localAddress: string | undefined): Dispatcher {
    if (proxy) return proxy;
    const key = localAddress ?? "";
    const existing = agents.get(key);
    if (existing) {
      agents.delete(key);
      agents.set(key, existing);
      return existing;
    }
    const agent = new Agent({
      // The family has to follow the source address: without it a host with both
      // A and AAAA records is reached over IPv6 even from an IPv4 source (seen 2026-11-26).
      connect: {
        timeout: connectTimeout,
        ...(localAddress
          ? { localAddress, family: isIP(localAddress) === 6 ? 6 : 4 }
          : {}),
      },
      bodyTimeout: timeout,
      headersTimeout: timeout,
      maxHeaderSize: MAX_HEADER_SIZE,
    });
    agents.set(key, agent);
    if (agents.size > maxAgents) {
      const [oldestKey, oldest] = agents.entries().next().value as [
        string,
        Agent,
      ];
      agents.delete(oldestKey);
      void oldest.close();
    }
    return agent;
  }

  return {
    fetch(localAddress) {
      const dispatcher = dispatcherFor(localAddress);
      // Node's fetch is undici's; it takes the dispatcher from the init.
      // Retry transport failures a couple of times before giving up: a single
      // dropped SYN used to fail a video page or PO-token mint outright.
      return async (input, init) => {
        const base: RequestInit & { dispatcher: Dispatcher } = {
          ...init,
          dispatcher,
        };
        const signal = init?.signal ?? undefined;
        const canRetry = replayableBody(input, init);
        for (let attempt = 0; ; attempt++) {
          try {
            return await globalThis.fetch(input, base);
          } catch (error) {
            // A caller abort (e.g. its own timeout) is final; only transport
            // failures before any response are worth another connection.
            if (signal?.aborted || !canRetry || !isTransientFetchError(error))
              throw error;
            const delay = retryDelays[attempt];
            if (delay === undefined) throw error;
            await new Promise((resolve) => setTimeout(resolve, delay));
          }
        }
      };
    },
    async close() {
      await Promise.all([...agents.values()].map((a) => a.close()));
      agents.clear();
      await proxy?.close();
    },
  };
}
