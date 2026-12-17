/**
 * Quick-action verbs the user can promote: the first two surface as thumbnail
 * hover buttons on desktop, the first four as the chip row atop the mobile
 * action sheet. Shared between the settings schema (server) and the rendering
 * components (client).
 */
export const QUICK_ACTION_VALUES = [
  "playlist",
  "queue",
  "like",
  "dislike",
  "watched",
  "ignore",
] as const;

export type QuickAction = (typeof QUICK_ACTION_VALUES)[number];

/** First three = thumbnail buttons; all four = the mobile sheet's chip row. */
export const DEFAULT_QUICK_ACTIONS: QuickAction[] = [
  "playlist",
  "queue",
  "watched",
  "ignore",
];

/**
 * Superseded defaults — profiles storing exactly one of these migrate to the
 * current default (so users who never customized follow default changes).
 */
export const LEGACY_DEFAULT_QUICK_ACTIONS_LIST: string[][] = [
  // pre-2026-07
  ["queue", "save", "like", "dislike"],
  // the Ignore-in-overlay default (Ignore replaced by Queue on the thumbnail)
  ["save", "ignore", "watched", "queue"],
  // before Save became the playlist picker (2026-12)
  ["save", "queue", "watched", "ignore"],
];

export const QUICK_ACTION_LABELS: Record<QuickAction, string> = {
  playlist: "Save to playlist",
  queue: "Queue",
  like: "Like",
  dislike: "Dislike",
  watched: "Mark watched",
  ignore: "Ignore",
};

/**
 * Stored verbs from before Save became the playlist picker: "save" now means
 * the same control as "playlist", so it maps there (deduplicated).
 */
export function migrateQuickActions(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const out: unknown[] = [];
  for (const v of value) {
    const id = v === "save" ? "playlist" : v;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}
