import { isIP } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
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
   * Delays between retries for retryable transport failures. Pre-dispatch
   * failures retry re-sendable requests; ambiguous disconnects retry only
   * bodyless GET/HEAD. Defaults to [200, 500, 1000], so four attempts in total.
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

type ErrorClass = "pre-dispatch" | "ambiguous" | "none";

/**
 * Failures that provably happen before any request bytes can reach the server:
 * DNS resolution, routing or the TCP connect itself.
 */
const PRE_DISPATCH_CODES = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
  "ENOTFOUND",
]);

/**
 * Disconnects that may happen before or after the request was delivered.
 * Safe to replay only for bodyless GET/HEAD.
 */
const AMBIGUOUS_DISCONNECT_CODES = new Set([
  "UND_ERR_SOCKET",
  "UND_ERR_CLOSED",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
]);

/** Combine nested error evidence conservatively; any unknown blocks retries. */
function mergeErrorClasses(classes: readonly ErrorClass[]): ErrorClass {
  if (classes.length === 0) return "none";
  if (classes.includes("none")) return "none";
  if (classes.includes("ambiguous")) return "ambiguous";
  return "pre-dispatch";
}

function classifyFetchError(error: unknown, depth = 0): ErrorClass {
  if (depth > 4 || !error || typeof error !== "object") return "none";
  const found: ErrorClass[] = [];
  const rawCode = (error as { code?: unknown }).code;
  if (typeof rawCode === "string") {
    if (PRE_DISPATCH_CODES.has(rawCode)) found.push("pre-dispatch");
    else if (AMBIGUOUS_DISCONNECT_CODES.has(rawCode)) found.push("ambiguous");
    else return "none";
  }
  const aggregate = error as { errors?: unknown };
  if (Array.isArray(aggregate.errors) && aggregate.errors.length > 0) {
    found.push(
      mergeErrorClasses(
        aggregate.errors.map((e) => classifyFetchError(e, depth + 1)),
      ),
    );
  }
  const cause = (error as { cause?: unknown }).cause;
  if (cause !== undefined && cause !== null && cause !== error) {
    found.push(classifyFetchError(cause, depth + 1));
  }
  return mergeErrorClasses(found);
}

/** Whether an error is a retryable transport failure (never an HTTP response). */
export function isTransientFetchError(error: unknown, depth = 0): boolean {
  return classifyFetchError(error, depth) !== "none";
}

type FetchInput = string | URL | Request;

function effectiveMethod(
  input: FetchInput,
  init: RequestInit | undefined,
): string {
  if (init?.method !== undefined) return String(init.method).toUpperCase();
  if (input instanceof Request) return input.method.toUpperCase();
  return "GET";
}

function effectiveRedirect(
  input: FetchInput,
  init: RequestInit | undefined,
): NonNullable<RequestInit["redirect"]> {
  if (init?.redirect !== undefined) return init.redirect;
  if (input instanceof Request) return input.redirect;
  return "follow";
}

function effectiveSignal(
  input: FetchInput,
  init: RequestInit | undefined,
): AbortSignal | undefined {
  // A null init.signal is an explicit override that clears Request.signal.
  if (init?.signal !== undefined) return init.signal ?? undefined;
  if (input instanceof Request) return input.signal;
  return undefined;
}

/** Bodies that can be serialized again without consuming a stream. */
function isResendableBody(body: unknown): boolean {
  if (typeof body === "string") return true;
  if (body instanceof URLSearchParams) return true;
  if (typeof Blob !== "undefined" && body instanceof Blob) return true;
  if (body instanceof ArrayBuffer) return true;
  if (ArrayBuffer.isView(body)) return true;
  if (typeof FormData !== "undefined" && body instanceof FormData) return true;
  return false;
}

/** Whether the effective request body can be sent again safely. */
function replayableBody(
  input: FetchInput,
  init: RequestInit | undefined,
): boolean {
  if (init?.body != null) return isResendableBody(init.body);
  if (input instanceof Request && input.body !== null) return false;
  return true;
}

async function waitForRetry(
  ms: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (!signal) {
    await sleep(ms);
    return;
  }
  try {
    await sleep(ms, undefined, { signal });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw error;
  }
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
      // Retry provided transport failures without replaying ambiguous writes.
      return async (input, init) => {
        const base: RequestInit & { dispatcher: Dispatcher } = {
          ...init,
          dispatcher,
        };
        const signal = effectiveSignal(input, init);
        const method = effectiveMethod(input, init);
        const redirect = effectiveRedirect(input, init);
        const canResend = replayableBody(input, init);
        const safeMethod = method === "GET" || method === "HEAD";
        for (let attempt = 0; ; attempt++) {
          try {
            return await globalThis.fetch(input, base);
          } catch (error) {
            // A caller abort (e.g. its own timeout) is final.
            if (signal?.aborted || !canResend) throw error;
            const failure = classifyFetchError(error);
            if (failure === "none") throw error;
            // Ambiguous disconnects replay only bodyless GET/HEAD; other
            // methods retry only provable pre-dispatch failures and only when
            // a followed redirect cannot have sent an earlier request.
            const retryable =
              safeMethod ||
              (failure === "pre-dispatch" && redirect !== "follow");
            if (!retryable) throw error;
            const delay = retryDelays[attempt];
            if (delay === undefined) throw error;
            await waitForRetry(delay, signal);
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
