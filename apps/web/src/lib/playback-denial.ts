/**
 * Explicit refusals received on the normal manifest request.
 *
 * Kept separate from transport, decode and unsupported failures: only a
 * structured gateway refusal or an HTTP 429 proves the source itself was
 * denied. Guessing from a native media error would hide real transient faults.
 */
export type PlaybackDenial = "blocked" | "rate-limited";

/**
 * Explicit refusal kinds in the gateway's media-route JSON body
 * (`{ error: kind, reason }`). Video-specific answers such as login-required
 * or age-restricted are not refusals of OwnTube and keep the normal path.
 */
const REFUSAL_ERROR_KINDS = new Set(["bot-check", "unplayable"]);

/** dash.js `Errors.DOWNLOAD_ERROR_ID_MANIFEST_CODE` in the installed 5.2.0. */
const DASH_MANIFEST_DOWNLOAD_ERROR_CODE = 25;

type DashTransferError = {
  code?: number | null;
  data?: {
    request?: { type?: string | null } | null;
    response?: { status?: number | null; data?: unknown } | null;
  } | null;
} | null;

function asDashTransferError(error: unknown): DashTransferError {
  if (!error || typeof error !== "object") return null;
  return error as DashTransferError;
}

function parseJsonObject(body: unknown): Record<string, unknown> | null {
  let value = body;
  if (typeof body === "string") {
    const text = body.trim();
    if (!text.startsWith("{")) return null;
    try {
      value = JSON.parse(text);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/**
 * Classify a manifest HTTP response. A bare 403 (for example the gateway's
 * plain-text "bad signature") is not a denial; only its structured refusal
 * JSON or any 429 is.
 */
export function classifyManifestDenial(
  status: number | null | undefined,
  body: unknown,
): PlaybackDenial | null {
  if (status === 429) return "rate-limited";
  if (status !== 403) return null;
  const error = parseJsonObject(body)?.error;
  return typeof error === "string" && REFUSAL_ERROR_KINDS.has(error)
    ? "blocked"
    : null;
}

/** Whether a dash.js error is the terminal manifest-load failure. */
export function isDashManifestLoadFailure(error: unknown): boolean {
  const err = asDashTransferError(error);
  if (!err) return false;
  return (
    err.code === DASH_MANIFEST_DOWNLOAD_ERROR_CODE ||
    err.data?.request?.type === "MPD"
  );
}

/**
 * Read a structured refusal from dash.js's fatal manifest-load payload.
 * dash.js 5.2.0 attaches `{ request, response }` as the DashJSError's `data`;
 * `response.status` and `response.data` are the gateway's real response.
 */
export function classifyDashManifestFailure(
  error: unknown,
): PlaybackDenial | null {
  if (!isDashManifestLoadFailure(error)) return null;
  const err = asDashTransferError(error);
  if (!err) return null;
  return classifyManifestDenial(
    err.data?.response?.status,
    err.data?.response?.data,
  );
}

type HlsManifestErrorData = {
  details?: string | null;
  response?: { code?: number | null; data?: unknown } | null;
  networkDetails?: unknown;
} | null;

/**
 * Read a structured refusal from hls.js's fatal manifest-load payload.
 * Only the top-level `MANIFEST_LOAD_ERROR` (passed in as `manifestLoadError`
 * from the hook's `HlsCtor.ErrorDetails`, so this module needs no hls.js
 * runtime import) qualifies — level/track/segment loads keep hls.js's own
 * retry/switch recovery. hls.js 1.6.16 (default XHR loader) puts the HTTP
 * status in `response.code`, leaves `response.data` undefined on error, and
 * passes the XHR itself as `networkDetails`, whose text `responseText`
 * holds the gateway's JSON refusal body. 4xx statuses are not retried by the
 * default manifest load policy (`retryForHttpStatus` excludes 400–499), so
 * this is the single manifest request. Native HLS exposes no status or body,
 * so it stays generic. Never throws on foreign shapes: only a plain object
 * with a string `responseText` is read.
 */
export function classifyHlsManifestFailure(
  error: unknown,
  manifestLoadError: string,
): PlaybackDenial | null {
  if (!error || typeof error !== "object") return null;
  const err = error as HlsManifestErrorData;
  if (!err || err.details !== manifestLoadError) return null;
  const details = err.networkDetails;
  const text =
    details &&
    typeof details === "object" &&
    "responseText" in details &&
    typeof details.responseText === "string" &&
    details.responseText !== ""
      ? details.responseText
      : undefined;
  return classifyManifestDenial(err.response?.code, err.response?.data ?? text);
}
