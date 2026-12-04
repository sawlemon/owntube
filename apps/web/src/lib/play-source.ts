/**
 * Where a play was started from, for play sessions: the app keeps its last two
 * paths (NavigationTrail in the shell notes each one), and the up-next player
 * marks its own navigation. Client-only, module state.
 */

let currentPath: string | null = null;
let previousPath: string | null = null;
let pendingMark: string | null = null;

/** Called by the shell on every navigation, with path and query. */
export function notePath(path: string): void {
  if (path === currentPath) return;
  previousPath = currentPath;
  currentPath = path;
}

/** The next navigation was made by the player (up next / autoplay), not a click. */
export function markNextPlaySource(source: string): void {
  pendingMark = source;
}

/** The kind of page a path is. */
export function sourceCategory(path: string | null): string {
  if (!path) return "direct";
  const pathname = path.split("?")[0] ?? path;
  if (pathname === "/") return "home";
  const first = pathname.split("/")[1] ?? "";
  switch (first) {
    case "recommended":
    case "search":
    case "channel":
    case "subscriptions":
    case "history":
    case "playlist":
    case "playlists":
    case "queue":
    case "saved":
    case "favorites":
    case "live":
    case "shorts":
    case "music":
    case "tags":
      return first;
    case "watch":
      return "watch_page";
    default:
      return "other";
  }
}

/**
 * The source of a play starting now. A sitting that starts on the page it was
 * opened from (Shorts, or replaying on the watch page) counts that page.
 */
export function takePlaySource(): {
  source: string;
  sourcePath: string | null;
} {
  if (pendingMark) {
    const source = pendingMark;
    pendingMark = null;
    return { source, sourcePath: previousPath };
  }
  const here = currentPath ? sourceCategory(currentPath) : "direct";
  if (here === "shorts") return { source: "shorts", sourcePath: currentPath };
  return { source: sourceCategory(previousPath), sourcePath: previousPath };
}
