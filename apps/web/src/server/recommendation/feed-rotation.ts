/**
 * Rotation for the Recommended feed: every new view (opening or reloading the
 * page) puts the picks not shown yet before the ones earlier views showed, so
 * a reload brings videos the user has not seen. Strong picks are the
 * exception: they keep their place until watched or dismissed, so only the
 * medium and weak ones make way. Once most of the stream has been shown, the
 * feed asks for new candidates (pool-epoch.ts). Within one view the order is
 * fixed — refetches after a like or a refocus, and every page of the scroll,
 * read the same order, so the feed never reshuffles under the user.
 *
 * Kept in memory: a restart only forgets what was shown, and the feed then
 * starts from its plain ranking again.
 */

/**
 * Relevance (`recoScore`) at which a pick counts as strong and is not rotated
 * away. About the top 5% of a typical pool (measured: p05 0.82, median 0.55).
 */
export const STRONG_SCORE = 0.8;
/** Strong picks held in place at most: about one shelf, so reloads still bring new videos. */
export const MAX_STRONG = 12;
/** Showings older than this no longer count. */
export const SHOWN_TTL_MS = 3 * 24 * 60 * 60 * 1000;
/** Views kept per user (a few tabs at once). */
const MAX_VIEWS_PER_USER = 4;
/** Shown videos remembered per user. */
const MAX_SHOWN_PER_USER = 3000;

type Shown = { views: number; lastShownAt: number };

/** The picks held in place: the first `MAX_STRONG` at `STRONG_SCORE` or above. */
export function strongPicks(
  stream: readonly { videoId: string; recoScore?: number }[],
): Set<string> {
  const out = new Set<string>();
  for (const video of stream) {
    if (out.size >= MAX_STRONG) break;
    if ((video.recoScore ?? 0) >= STRONG_SCORE) out.add(video.videoId);
  }
  return out;
}

/**
 * The stream for a new view: the less often a video was shown in earlier
 * views, the earlier it comes, then the ranking's order. The strong picks
 * count as never shown, so they keep their rank at the top.
 */
export function rotateStream<T extends { videoId: string; recoScore?: number }>(
  stream: readonly T[],
  timesShown: (videoId: string) => number,
): T[] {
  const strong = strongPicks(stream);
  return stream
    .map((video, index) => ({
      video,
      shown: strong.has(video.videoId) ? 0 : timesShown(video.videoId),
      index,
    }))
    .sort((a, b) => a.shown - b.shown || a.index - b.index)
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
    isNewView(userId: number, viewId: string): boolean {
      return !users.get(userId)?.views.some((v) => v.id === viewId);
    },

    /**
     * Share of the stream's rotating picks (all but the strong ones) shown in
     * earlier views: near 1, a new view can only reshuffle them.
     */
    shownShare(
      userId: number,
      stream: readonly { videoId: string; recoScore?: number }[],
    ): number {
      const s = state(userId);
      const strong = strongPicks(stream);
      const rotating = stream.filter((v) => !strong.has(v.videoId));
      if (rotating.length === 0) return 0;
      const shown = rotating.filter((v) => timesShown(s, v.videoId) > 0);
      return shown.length / rotating.length;
    },

    /** The stream in the order of view `viewId`, starting the view if it is new. */
    order<T extends { videoId: string; recoScore?: number }>(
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
