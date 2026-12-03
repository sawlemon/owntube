/**
 * Pure helpers for the player's YouTube-style keys (player-keyboard.ts).
 * Speed and frame steps follow TypeType's player (MIT, TypeType-Video/TypeType-Frontend).
 */

export const RATE_STEP = 0.25;
export const MIN_KEYBOARD_RATE = 0.25;
export const MAX_KEYBOARD_RATE = 4;
/** One frame at 30 fps: `,` / `.` step this far while paused. */
export const FRAME_STEP_SECONDS = 1 / 30;

/** Shift+. / Shift+, : the next speed, in 0.25 steps between 0.25× and 4×. */
export function nextKeyboardRate(current: number, delta: number): number {
  const next = Math.round((current + delta) * 100) / 100;
  return Math.min(MAX_KEYBOARD_RATE, Math.max(MIN_KEYBOARD_RATE, next));
}

/**
 * 0–9 jump to 0%–90%. Read by key position like YouTube, so the top row works
 * on layouts where it types other characters without Shift (AZERTY).
 */
export function seekPercentFromCode(code: string): number | null {
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  return digit ? Number(digit[1]) * 10 : null;
}

export function clampTime(t: number, duration: number): number {
  const max = Number.isFinite(duration) && duration > 0 ? duration : t;
  return Math.max(0, Math.min(t, max));
}
