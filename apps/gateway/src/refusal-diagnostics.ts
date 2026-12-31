/**
 * First-party diagnostics for the gateway's refusal answers.
 *
 * When YouTube refuses this client, a viewer sees "Blocked by YouTube" /
 * "YouTube is refusing OwnTube" before the first frame, and nothing in the
 * watch history says why. These events put one low-cardinality structured
 * line in the existing gateway log at the exact response points that hand
 * a refusal back (`GET /api/video/:id` and the manifest routes), so the
 * failures can be told apart afterwards: which stage refused, whether it
 * was a bot check or a rate-limit style refusal, and whether the gateway
 * synthesized the answer inside its own refusal cooldown.
 *
 * Privacy is by construction: the emitted line contains only the event
 * name and the allowlisted stage/category/origin/priority literals below.
 * No video ids, titles, raw refusal text, URLs, tokens, paths or host/user
 * data ever reach the logger — the free-text reason is read only for the
 * rate-limit wording check and is never emitted. Nothing is persisted
 * beyond the gateway's own log, no success is logged, and video-specific
 * restrictions (age-restricted, members-only, upcoming, gone) are skipped:
 * they say something about the video, not about this client.
 */

export type RefusalStage = "detail" | "manifest";
export type RefusalCategory =
  | "bot-check"
  | "unplayable"
  | "rate-limited"
  | "unknown";
export type RefusalOrigin = "gateway" | "cooldown";
export type RefusalPriority = "interactive" | "background";

export interface RefusalEventInput {
  stage: RefusalStage;
  /** YouTube's refusal kind (`Unplayable["kind"]`); only its allowlisted category is emitted. */
  kind: string;
  /** YouTube's free-text reason; read for the rate-limit wording check, never emitted. */
  reason?: string;
  priority: RefusalPriority;
  /**
   * True when the gateway answered from its own refusal cooldown's kept
   * refusal instead of asking YouTube (only the detail route knows this).
   */
  cooldown?: boolean;
}

export type RefusalLogger = (line: string) => void;

/**
 * How long an identical event is not repeated. The first occurrence always
 * emits, so the actionable event is never hidden; only the duplicates a
 * viewer retrying under a wall (or several devices at once) would stamp
 * into the log are folded away.
 */
const DEDUP_MS = 60_000;
const lastEmittedAt = new Map<string, number>();

/**
 * Evidenced rate-limit wording, aligned with the web classification. A bare
 * "try again later" is ambiguous and stays in the generic `unplayable`
 * category rather than being upgraded to `rate-limited`.
 */
const RATE_LIMITED = /rate limited|too many requests|http 429/i;

/**
 * The refusal kinds that say something about this client rather than the
 * video — the same set `isTransientRefusal` passes through uncached on the
 * detail route. Everything else (age-restricted, members-only, upcoming,
 * unavailable) is a verdict on the video and is never logged.
 */
export function isLoggableRefusalKind(kind: string): boolean {
  return (
    kind === "bot-check" || kind === "login-required" || kind === "unplayable"
  );
}

/** Maps a refusal onto its allowlisted category; the reason text stays unread beyond this check. */
export function refusalCategory(
  kind: string,
  reason?: string,
): RefusalCategory {
  // A bare sign-in wall is the same distrust of this anonymous session as
  // the explicit bot check (see `playability.ts`); age wording is already
  // diverted to its own video-specific kind upstream.
  if (kind === "bot-check" || kind === "login-required") return "bot-check";
  if (kind === "unplayable") {
    return RATE_LIMITED.test(reason ?? "") ? "rate-limited" : "unplayable";
  }
  return "unknown";
}

/**
 * Emits one structured refusal event through `logger`, unless the same
 * event was emitted within the last minute or the kind is a video-specific
 * restriction. The line is a fixed-shape JSON object of allowlisted
 * literals; nothing identifying can reach it.
 */
export function logRefusal(
  logger: RefusalLogger,
  input: RefusalEventInput,
  now: number = Date.now(),
): void {
  if (!isLoggableRefusalKind(input.kind)) return;
  const origin: RefusalOrigin = input.cooldown ? "cooldown" : "gateway";
  const category = refusalCategory(input.kind, input.reason);
  emit(logger, input.stage, category, origin, input.priority, now);
}

/**
 * Emits one fixed-shape event line for an already-classified refusal,
 * rate-limiting identical lines. Used by the manifest route, whose
 * refusal is known only after passing the same allowlist check here.
 */
export function emitRefusal(
  logger: RefusalLogger,
  input: {
    kind: string;
    category: RefusalCategory;
    stage: RefusalStage;
    origin: RefusalOrigin;
    priority: RefusalPriority;
  },
  now: number = Date.now(),
): void {
  if (!isLoggableRefusalKind(input.kind)) return;
  emit(logger, input.stage, input.category, input.origin, input.priority, now);
}

function emit(
  logger: RefusalLogger,
  stage: RefusalStage,
  category: RefusalCategory,
  origin: RefusalOrigin,
  priority: RefusalPriority,
  now: number,
): void {
  const key = `${stage}|${category}|${origin}|${priority}`;
  const last = lastEmittedAt.get(key);
  if (last !== undefined && now - last < DEDUP_MS) return;
  lastEmittedAt.set(key, now);
  logger(
    JSON.stringify({
      event: "gateway_refusal",
      stage,
      category,
      origin,
      priority,
    }),
  );
}

/** Where refusal events go in production: the gateway's existing stderr log. */
export const stderrRefusalLogger: RefusalLogger = (line) => {
  process.stderr.write(`${new Date().toISOString()} ${line}\n`);
};

/** The default when no sink is wired (tests): drop the event rather than spam the test log. */
export const noopRefusalLogger: RefusalLogger = () => {};

/** Clears the dedup memory (tests only). */
export function resetRefusalDiagnostics(): void {
  lastEmittedAt.clear();
}
