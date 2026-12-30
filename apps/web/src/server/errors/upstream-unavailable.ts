/** An explicit refusal from YouTube (bot check, rate limit) vs an ambiguous transport/outage failure. */
export type UpstreamUnavailableKind = "outage" | "refusal";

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
