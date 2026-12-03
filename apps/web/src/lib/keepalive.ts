/**
 * Browsers cap the bodies of in-flight keepalive requests at 64 KiB together
 * and refuse a request over it outright ("Failed to fetch"); this leaves
 * headroom for a ping already on its way.
 */
export const KEEPALIVE_BODY_LIMIT = 48 * 1024;

/** Whether a request body is small enough to send with `keepalive: true`. */
export function keepaliveFits(body: unknown): boolean {
  if (body == null) return true;
  if (typeof body !== "string") return false;
  return new TextEncoder().encode(body).byteLength <= KEEPALIVE_BODY_LIMIT;
}
