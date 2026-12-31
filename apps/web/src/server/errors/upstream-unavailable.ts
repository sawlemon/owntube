/**
 * An explicit refusal from YouTube (bot check, evidenced rate limit) vs an
 * ambiguous transport/outage failure vs a generic UNPLAYABLE answer that
 * evidences neither — shown as a neutral temporary state, claiming neither a
 * client block nor a per-video restriction.
 */
export type UpstreamUnavailableKind = "outage" | "refusal" | "unplayable";

export class UpstreamUnavailableError extends Error {
  readonly name = "UpstreamUnavailableError";
  readonly kind: UpstreamUnavailableKind;

  constructor(
    message = "Video instances are unavailable",
    kind: UpstreamUnavailableKind = "outage",
  ) {
    super(message);
    this.kind = kind;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
