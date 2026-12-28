/**
 * Pure helpers for the player's YouTube-style keys (player-keyboard.ts).
 * Speed and frame steps follow TypeType's player (MIT, TypeType-Video/TypeType-Frontend).
 */

/** Keys the watch page's player takes even while focus is elsewhere. */
export const PAGE_KEYS = new Set([
  " ",
  "n",
  "p",
  "k",
  "j",
  "l",
  "arrowleft",
  "arrowright",
  "m",
  "f",
  "c",
  "t",
  "i",
  "<",
  ">",
  ",",
  ".",
]);

const KEY_OWNING_ROLES =
  /^(slider|spinbutton|listbox|option|menu|menuitem|menuitemcheckbox|menuitemradio|tab|tablist|radio|radiogroup|combobox|textbox|grid|tree|treeitem)$/;

/** Structural subset of HTMLElement, so these decisions are pure and testable. */
export type KeyElement = {
  tagName: string;
  isContentEditable?: boolean;
  getAttribute: (name: string) => string | null;
  closest?: (selector: string) => unknown;
};

/** Elements that use Space/arrows/letters themselves (typing, sliders, menus, tabs). */
export function elementOwnsKeys(el: KeyElement): boolean {
  if (
    el.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT", "VIDEO", "AUDIO"].includes(el.tagName)
  ) {
    return true;
  }
  const role = el.getAttribute("role") ?? "";
  if (KEY_OWNING_ROLES.test(role)) return true;
  return Boolean(el.closest?.('[role="dialog"],[aria-modal="true"]'));
}

/**
 * True while any player menu or modal sheet is open. Menus own all keys
 * (including Escape, arrows and Space), so player shortcuts stand down.
 */
export function menusSuspendShortcuts(state: {
  settingsOpen: boolean;
  sheetOpen?: boolean;
  contextMenuOpen?: boolean;
}): boolean {
  return Boolean(
    state.settingsOpen || state.sheetOpen || state.contextMenuOpen,
  );
}

/**
 * Whether the player's global shortcut handler must leave a key alone.
 * Open menus own every key; typing fields and sliders own theirs everywhere;
 * outside the player only page keys apply, and only when no key-owning control
 * has focus.
 */
export function shouldIgnorePlayerShortcut(gate: {
  menusOpen: boolean;
  target: KeyElement | null;
  activeElement: KeyElement | null;
  inPlayer: boolean;
  globalShortcuts: boolean;
  key: string;
  code?: string;
}): boolean {
  if (gate.menusOpen) return true;
  if (
    gate.target &&
    (gate.target.isContentEditable ||
      ["INPUT", "TEXTAREA"].includes(gate.target.tagName))
  ) {
    return true;
  }
  if (gate.inPlayer) return false;
  const key = gate.key.toLowerCase();
  if (
    !gate.globalShortcuts ||
    !(PAGE_KEYS.has(key) || seekPercentFromCode(gate.code ?? "") !== null)
  ) {
    return true;
  }
  // Space on the page only when nothing is focused (on a button it presses
  // the button); the rest unless a control owns the keys.
  if (
    key === " " &&
    gate.activeElement &&
    gate.activeElement.tagName !== "BODY"
  ) {
    return true;
  }
  if (gate.activeElement && elementOwnsKeys(gate.activeElement)) return true;
  return false;
}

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

/** Within this many seconds of a chapter's start, Option+← goes to the one before. */
export const CHAPTER_RESTART_WINDOW_SECONDS = 3;

/**
 * Option+→ / Option+←, as on YouTube: the start of the next chapter, or back
 * to the start of this one (the previous one when it has only just begun).
 * Null when there is no chapter to go to.
 */
export function chapterJumpTarget(
  chapters: readonly { startSeconds: number }[],
  currentTime: number,
  direction: -1 | 1,
): number | null {
  if (chapters.length < 2) return null;
  let current = 0;
  for (let i = 0; i < chapters.length; i++) {
    if ((chapters[i]?.startSeconds ?? Infinity) <= currentTime) current = i;
  }
  if (direction === 1) {
    return chapters[current + 1]?.startSeconds ?? null;
  }
  const start = chapters[current]?.startSeconds ?? 0;
  if (currentTime - start > CHAPTER_RESTART_WINDOW_SECONDS) return start;
  return chapters[current - 1]?.startSeconds ?? start;
}
