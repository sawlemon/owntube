/**
 * Autoplay that survives the browser's autoplay policy.
 *
 * Safari (iPhone and iPad above all) refuses unmuted autoplay without a recent
 * user gesture, and a watch page reached by a client-side navigation has
 * usually lost it by the time the source is ready. The video then sat paused
 * at 0:00 until the viewer touched it. Like YouTube, start it muted instead and
 * offer to unmute: the element dispatches `AUTOPLAY_MUTED_EVENT`, which the
 * player adapter turns into a "Tap to unmute" prompt.
 */

/** Dispatched on the media element after it started muted because of the policy. */
export const AUTOPLAY_MUTED_EVENT = "ot:autoplay-muted";

// Elements muted by the fallback below, so the player adapter's user-intent
// restoration doesn't immediately undo the policy mute before the event lands.
const autoplayMuted = new WeakSet<HTMLMediaElement>();

/** True while the element is muted only because unmuted autoplay was refused. */
export function isAutoplayMuted(el: HTMLMediaElement): boolean {
  return autoplayMuted.has(el);
}

/** The viewer took over the mute state; stop treating it as the fallback's. */
export function clearAutoplayMuted(el: HTMLMediaElement): void {
  autoplayMuted.delete(el);
}

function isAutoplayPolicyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { name?: unknown }).name === "NotAllowedError"
  );
}

/**
 * Play muted after the browser refused unmuted playback. Leaves the element
 * unmuted again when even muted playback is refused.
 */
export function retryAutoplayMuted(el: HTMLMediaElement): Promise<void> {
  if (el.muted) return Promise.resolve();
  el.muted = true;
  autoplayMuted.add(el);
  return el.play().then(
    () => {
      // play() resolved asynchronously: the element may have been unmuted
      // behind our back while it was pending. Only announce the fallback
      // while the element is still actually muted by it — a late event
      // would resurrect the muted icon/prompt over audible playback.
      if (el.muted && autoplayMuted.has(el)) {
        el.dispatchEvent(new Event(AUTOPLAY_MUTED_EVENT));
      } else {
        autoplayMuted.delete(el);
      }
    },
    () => {
      // Only ours to undo while our marker is still the active one: if the
      // viewer (or the adapter) took over the mute state while play() was
      // pending, a late rejection must not undo their explicit change.
      if (!autoplayMuted.has(el)) return;
      autoplayMuted.delete(el);
      el.muted = false;
    },
  );
}

/**
 * `el.play()` for autoplay: unmuted first, muted when the autoplay policy
 * refuses that. Never rejects; other failures (an aborted load, a source
 * error) are left to the element's own error handling.
 */
export function autoplayWithMutedFallback(el: HTMLMediaElement): Promise<void> {
  return el.play().catch((err: unknown) => {
    if (isAutoplayPolicyError(err)) return retryAutoplayMuted(el);
  });
}
