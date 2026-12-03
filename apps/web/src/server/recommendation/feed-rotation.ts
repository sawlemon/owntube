/**
 * Rotation for the Recommended feed: every new view (opening or reloading the
 * page) moves videos already shown in earlier views down the stream, so a
 * reload brings picks the user has not seen yet. Within one view the order is
 * fixed — refetches after a like or a refocus, and every page of the scroll,
 * read the same order, so the feed never reshuffles under the user.
 *
 * Kept in memory: a restart only forgets what was shown, and the feed then
 * starts from its plain ranking again.
 */

/**
 * Places a video moves down for each earlier view it was shown in: about two
 * and a half 24-video pages, so the first pages after a reload are all new.
 */
export const SLOTS_PER_SHOWING = 60;
/** Showings older than this no longer count. */
export const SHOWN_TTL_MS = 3 * 24 * 60 * 60 * 1000;
/** Views kept per user (a few tabs at once). */
const MAX_VIEWS_PER_USER = 4;
/** Shown videos remembered per user. */
const MAX_SHOWN_PER_USER = 3000;

type Shown = { views: number; lastShownAt: number };

/**
 * The stream for a new view: each video sinks `SLOTS_PER_SHOWING` places per
 * earlier view it was shown in. On a tie the less-shown video goes first, then
 * the ranking's order.
 */
export function rotateStream<T extends { videoId: string }>(
  stream: readonly T[],
  timesShown: (videoId: string) => number,
): T[] {
  return stream
    .map((video, index) => {
      const shown = timesShown(video.videoId);
      return { video, key: index + SLOTS_PER_SHOWING * shown, shown, index };
    })
    .sort((a, b) => a.key - b.key || a.shown - b.shown || a.index - b.index)
    .map((entry) => entry.video);
}

/**
 * The stream in a view's order: videos the view has fixed keep their place,
 * videos the stream no longer has (disliked, blocked) are dropped, and videos
 * new to the stream follow in the stream's order.
 */
export function inViewOrder<T extends { videoId: string }>(
  stream: readonly T[],
  order: readonly string[],
): T[] {
  const byId = new Map(stream.map((video) => [video.videoId, video]));
  const out: T[] = [];
  for (const id of order) {
    const video = byId.get(id);
    if (video) {
      out.push(video);
      byId.delete(id);
    }
  }
  for (const video of stream) {
    if (byId.has(video.videoId)) out.push(video);
  }
  return out;
}

type View = { id: string; order: string[]; marked: Set<string> };
type UserState = { views: View[]; shown: Map<string, Shown> };

export function createFeedRotation(now: () => number = Date.now) {
  const users = new Map<number, UserState>();

  function state(userId: number): UserState {
    let s = users.get(userId);
    if (!s) {
      s = { views: [], shown: new Map() };
      users.set(userId, s);
    }
    return s;
  }

  function timesShown(s: UserState, videoId: string): number {
    const shown = s.shown.get(videoId);
    if (!shown) return 0;
    if (now() - shown.lastShownAt > SHOWN_TTL_MS) {
      s.shown.delete(videoId);
      return 0;
    }
    return shown.views;
  }

  return {
    /** The stream in the order of view `viewId`, starting the view if it is new. */
    order<T extends { videoId: string }>(
      userId: number,
      viewId: string,
      stream: readonly T[],
    ): T[] {
      const s = state(userId);
      const view = s.views.find((v) => v.id === viewId);
      if (view) return inViewOrder(stream, view.order);
      const rotated = rotateStream(stream, (id) => timesShown(s, id));
      s.views.push({
        id: viewId,
        order: rotated.map((v) => v.videoId),
        marked: new Set(),
      });
      if (s.views.length > MAX_VIEWS_PER_USER) s.views.shift();
      return rotated;
    },

    /** Records videos served to view `viewId`; each counts once per view. */
    markShown(userId: number, viewId: string, videoIds: readonly string[]) {
      const s = state(userId);
      const view = s.views.find((v) => v.id === viewId);
      if (!view) return;
      const at = now();
      for (const id of videoIds) {
        if (view.marked.has(id)) continue;
        view.marked.add(id);
        const prev = s.shown.get(id);
        s.shown.delete(id);
        s.shown.set(id, {
          views:
            (prev && at - prev.lastShownAt <= SHOWN_TTL_MS ? prev.views : 0) +
            1,
          lastShownAt: at,
        });
      }
      // Map order is least recently shown first.
      while (s.shown.size > MAX_SHOWN_PER_USER) {
        const oldest = s.shown.keys().next().value;
        if (oldest === undefined) break;
        s.shown.delete(oldest);
      }
    },
  };
}

export const feedRotation = createFeedRotation();
