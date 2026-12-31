import {
  GatewayError,
  isNotCached,
  type VideoOption,
} from "@owntube/contracts/client";
import type { VideoDetail as GatewayVideoDetail } from "@owntube/contracts/model";
import type {
  ChannelPageInput,
  ChannelPageResult,
  LiveInput,
  LiveVideosResult,
  RelatedVideosResult,
  SearchVideosInput,
  SearchVideosResult,
  UnifiedVideo,
  VideoCommentsInput,
  VideoCommentsResult,
  VideoDetail,
} from "@/server/catalog/types";
import { RateLimitExceededError } from "@/server/errors/rate-limit-exceeded";
import { UpstreamAgeRestrictedError } from "@/server/errors/upstream-age-restricted";
import { UpstreamLiveUpcomingError } from "@/server/errors/upstream-live-upcoming";
import { UpstreamUnavailableError } from "@/server/errors/upstream-unavailable";
import {
  SIGN_IN_REQUIRED_REASON,
  UpstreamVideoUnavailableError,
} from "@/server/errors/upstream-video-unavailable";
import { gateway } from "@/server/gateway/client";
import {
  largestImage,
  toUnifiedChannel,
  toUnifiedComment,
  toUnifiedVideo,
  toVideoDetail,
} from "@/server/gateway/map";
import { signedVideoPage } from "@/server/gateway/playback";

/**
 * YouTube's catalogue for the web app, read from the gateway. The gateway
 * caches (fresh, stale on failure, shared misses), so nothing here does.
 */

/** A `cache: "only"` read found nothing; the caller renders without it. */
export class CatalogNotCachedError extends Error {
  readonly name = "CatalogNotCachedError";
}

export type CacheMode = { cache?: "only" | "refresh" };

/** Cache + scheduling priority for a single video page read. */
export type VideoReadOptions = VideoOption;

/** The gateway's failures as the web app's typed errors. */
function rethrow(error: unknown): never {
  if (isNotCached(error)) throw new CatalogNotCachedError("not cached");
  if (error instanceof GatewayError) {
    if (error.status === 429) throw new RateLimitExceededError(error.message);
    if (error.status === 400)
      throw new UpstreamVideoUnavailableError("This link is not valid.");
    throw new UpstreamUnavailableError(
      `YouTube is unavailable right now. Try again later. (${error.message})`,
    );
  }
  throw error;
}

export async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    rethrow(error);
  }
}

function throwIfUnplayable(d: GatewayVideoDetail): void {
  const u = d.unplayable;
  if (!u) return;
  switch (u.kind) {
    case "age-restricted":
      throw new UpstreamAgeRestrictedError(
        "This video is age-restricted, and OwnTube watches without an account.",
        d.videoId,
      );
    case "upcoming":
      throw new UpstreamLiveUpcomingError(
        u.reason,
        d.videoId,
        d.startsAt === undefined ? undefined : Math.floor(d.startsAt / 1000),
      );
    case "login-required":
      throw new UpstreamVideoUnavailableError(
        SIGN_IN_REQUIRED_REASON,
        d.videoId,
      );
    case "bot-check":
      throw new UpstreamUnavailableError(
        "YouTube is checking OwnTube for bots right now. Try again in a while.",
        "refusal",
      );
    // The gateway's generic kind is a catchall, not proof of a client block:
    // only an evidenced rate-limit reason is a refusal. A reason that is a
    // verdict on the video keeps the ordinary unavailable panel; anything
    // else (including a bare "try again later") stays a neutral temporary
    // state. All three remain terminal here — the watch page renders them
    // without re-asking, and the gateway does not keep transient answers.
    case "unplayable":
      if (RATE_LIMITED_UNPLAYABLE_REASON.test(u.reason))
        throw new UpstreamUnavailableError(
          `YouTube is refusing OwnTube right now. Try again in a while. (${u.reason})`,
          "refusal",
        );
      if (ORDINARY_UNPLAYABLE_REASON.test(u.reason))
        throw new UpstreamVideoUnavailableError(u.reason, d.videoId);
      throw new UpstreamUnavailableError(
        `${GENERIC_UNPLAYABLE_MESSAGE} (${u.reason})`,
        "unplayable",
      );
    default:
      throw new UpstreamVideoUnavailableError(u.reason, d.videoId);
  }
}

/** YouTube's reasons for a video that is gone for good (the gateway's 502 body). */
const GONE_REASON =
  /video is unavailable|private video|has been removed|no longer available|account .*terminated|does not exist/i;

/**
 * Reasons under the gateway's generic `unplayable` kind that are verdicts on
 * the video itself (gone, private, claimed, restricted) rather than evidence
 * the client was refused; these keep the ordinary per-video unavailable
 * panel. Everything else generic stays neutral (see `throwIfUnplayable`).
 */
const ORDINARY_UNPLAYABLE_REASON =
  /video is unavailable|video is not available|this video is private|has been removed|no longer available|account .*terminated|does not exist|claimed content|copyright|blocked in your|not available in your|not available in this country|age-restricted|members-only/i;

/**
 * The one generic-`unplayable` reason that evidences a client rate limit:
 * the gateway/youtube layer's own HTTP 429 or Retry-After answer. A bare
 * "try again later" is ambiguous (it can be a video-scoped temporary
 * answer) and deliberately does not qualify.
 */
const RATE_LIMITED_UNPLAYABLE_REASON =
  /rate limited|too many requests|http 429/i;

/** Neutral temporary copy for a generic UNPLAYABLE answer with no refusal evidence. */
const GENERIC_UNPLAYABLE_MESSAGE =
  "YouTube isn't playing this video right now. Try again in a while.";

/** Whether a gateway error says the video itself is gone, not that YouTube is down. */
export function isGoneVideoError(error: unknown): boolean {
  if (!(error instanceof GatewayError) || error.status !== 502) return false;
  const reason = (error.body as { reason?: unknown } | null)?.reason;
  return typeof reason === "string" && GONE_REASON.test(reason);
}

/**
 * A video's YouTube tags and category. A video that will not play for us
 * (age-restricted, members-only, blocked by a copyright claim) still answers
 * with what YouTube says about it; a removed or private one answers `gone`;
 * an evidenced refusal with no description at all (a bot check, or a
 * rate-limit reason) throws, so the caller tries again later. A generic
 * unplayable reason without that evidence stays best-effort: topics are
 * metadata, and claiming a refusal here would be unsupported.
 */
export async function fetchVideoTopics(
  videoId: string,
  opts: Pick<VideoReadOptions, "priority"> = {},
): Promise<{ tags: string[]; category?: string; gone?: boolean }> {
  let d: GatewayVideoDetail;
  try {
    d = await gateway().video(videoId, { priority: opts.priority });
  } catch (error) {
    if (isGoneVideoError(error)) return { tags: [], gone: true };
    rethrow(error);
  }
  const described = (d.keywords?.length ?? 0) > 0 || Boolean(d.category);
  if (!described && d.unplayable?.kind === "bot-check") {
    throw new UpstreamUnavailableError(
      `YouTube is refusing OwnTube right now. (${d.unplayable.reason})`,
    );
  }
  if (
    !described &&
    d.unplayable?.kind === "unplayable" &&
    RATE_LIMITED_UNPLAYABLE_REASON.test(d.unplayable.reason)
  ) {
    throw new UpstreamUnavailableError(
      `YouTube is refusing OwnTube right now. (${d.unplayable.reason})`,
    );
  }
  return { tags: d.keywords ?? [], category: d.category };
}

/**
 * A video page with signed playback URLs; throws why YouTube will not play it.
 * `input.cacheOnly` (or `opts.cache === "only"`) reads the gateway's cache
 * without asking YouTube, for previews/prefetch.
 */
export async function fetchVideoDetail(
  input: { videoId: string; cacheOnly?: boolean },
  opts: VideoReadOptions = {},
): Promise<VideoDetail> {
  const effective: VideoReadOptions = input.cacheOnly
    ? { ...opts, cache: "only" }
    : opts;
  const d = await call(() => gateway().video(input.videoId, effective));
  throwIfUnplayable(d);
  const signed = await signedVideoPage(d.videoId, {
    live: d.live === "live" || d.live === "post-live",
  });
  return toVideoDetail(d, signed);
}

/** List-row summaries by id, for stored lists (queue, history, saved, playlists). */
export async function fetchVideoSummaries(
  videoIds: readonly string[],
  opts: CacheMode = {},
): Promise<Map<string, UnifiedVideo>> {
  const out = new Map<string, UnifiedVideo>();
  const ids = [...new Set(videoIds)];
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const videos = await call(() => gateway().videos(batch, opts));
    for (const v of videos) out.set(v.videoId, toUnifiedVideo(v));
  }
  return out;
}

/** YouTube's own related list (on the video page). */
export async function fetchRelatedVideos(
  input: { videoId: string },
  limit = 20,
  opts: VideoReadOptions = {},
): Promise<RelatedVideosResult> {
  const d = await call(() => gateway().video(input.videoId, opts));
  return { videos: d.related.map(toUnifiedVideo).slice(0, limit) };
}

export async function fetchVideoComments(
  input: VideoCommentsInput,
  opts: CacheMode = {},
): Promise<VideoCommentsResult> {
  const page = await call(() =>
    gateway().comments(input.videoId, {
      sort: input.sortBy,
      ...(input.continuation ? { continuation: input.continuation } : {}),
      ...opts,
    }),
  );
  return {
    videoId: input.videoId,
    comments: page.comments.map(toUnifiedComment),
    continuation: page.continuation ?? null,
    commentCount: page.count?.value,
  };
}

/** Videos shown per search page in the UI. Upstream returns a full page
 * per ask regardless; slicing here only bounds what renders, the saving
 * comes from fetching further pages only on explicit Load more clicks
 * (see search-results-grid) and the gateway's search cooldown. */
export const SEARCH_PAGE_SIZE = 15;

export async function searchVideos(
  input: SearchVideosInput,
): Promise<SearchVideosResult> {
  const page = await call(() =>
    gateway().search(input.q, {
      ...(input.date ? { uploadDate: input.date } : {}),
      ...(input.continuation ? { continuation: input.continuation } : {}),
    }),
  );
  const limit = input.limit ?? SEARCH_PAGE_SIZE;
  const videos = page.videos.map(toUnifiedVideo).slice(0, limit);
  return {
    videos,
    channels: page.channels.map(toUnifiedChannel),
    continuation: page.continuation ?? null,
  };
}

/** YouTube's Live page: streams live now. */
export async function fetchLiveVideos(
  input: LiveInput = {},
  opts: CacheMode = {},
): Promise<LiveVideosResult> {
  const page = await call(() => gateway().live(opts));
  const videos = page.videos.map(toUnifiedVideo);
  return { videos: input.limit ? videos.slice(0, input.limit) : videos };
}

const UCID_RE = /^UC[0-9A-Za-z_-]{22}$/;

/**
 * Decode a channel token that may arrive percent-encoded from the URL path
 * (Next does not reliably decode the dynamic segment, so "@" can reach us as
 * "%40", or double-encoded).
 */
export function normalizeChannelToken(raw: string): string {
  let s = raw.trim();
  for (let i = 0; i < 3 && /%[0-9a-fA-F]{2}/.test(s); i++) {
    try {
      const decoded = decodeURIComponent(s);
      if (decoded === s) break;
      s = decoded;
    } catch {
      break;
    }
  }
  return s;
}

/** A `UC…` id for a channel id, `@handle`, or custom/user name; undefined when YouTube knows none. */
export async function resolveChannelId(
  token: string,
): Promise<string | undefined> {
  const t = normalizeChannelToken(token);
  if (UCID_RE.test(t)) return t;
  const bare = t.replace(/^@/, "");
  const forms = t.startsWith("@")
    ? [`https://www.youtube.com/@${bare}`]
    : [
        `https://www.youtube.com/@${bare}`,
        `https://www.youtube.com/c/${bare}`,
        `https://www.youtube.com/user/${bare}`,
      ];
  for (const url of forms) {
    const id = await call(() => gateway().resolveChannel(url)).catch(
      () => null,
    );
    if (id && UCID_RE.test(id)) return id;
  }
  return undefined;
}

export async function fetchChannelPage(
  input: ChannelPageInput,
  opts: CacheMode = {},
): Promise<ChannelPageResult> {
  const channelId =
    (await resolveChannelId(input.channelId)) ?? input.channelId;
  if (!UCID_RE.test(channelId))
    throw new UpstreamVideoUnavailableError("This channel does not exist.");
  const page = await call(() =>
    gateway().channel(channelId, {
      tab: input.tab ?? "videos",
      ...(input.continuation ? { continuation: input.continuation } : {}),
      ...opts,
    }),
  );
  const c = page.channel;
  return {
    channelId,
    name: c?.name,
    description: c?.description,
    avatarUrl: c ? largestImage(c.avatars) : undefined,
    bannerUrl: c ? largestImage(c.banners) : undefined,
    subscriberCount: c?.subscribers?.value,
    // Members-only uploads are listed like any other, but cannot be watched anonymously.
    videos: page.videos.filter((v) => !v.membersOnly).map(toUnifiedVideo),
    continuation: page.continuation ?? null,
  };
}

export type ChannelPlaylistSummary = {
  playlistId: string;
  title: string;
  thumbnailUrl: string | null;
  videoCount: number | null;
};

/** The channel's public playlists (first page). */
export async function fetchChannelPlaylists(input: {
  channelId: string;
}): Promise<{ playlists: ChannelPlaylistSummary[] }> {
  const page = await call(() =>
    gateway().channel(input.channelId, { tab: "playlists" }),
  );
  return {
    playlists: page.playlists.map((p) => ({
      playlistId: p.playlistId,
      title: p.title,
      thumbnailUrl: largestImage(p.thumbnails) ?? null,
      videoCount: p.videoCount ?? null,
    })),
  };
}

export type YtPlaylistResult = {
  playlistId: string;
  title: string;
  channelId: string | null;
  channelName: string | null;
  videos: UnifiedVideo[];
  continuation: string | null;
};

export async function fetchYtPlaylist(input: {
  playlistId: string;
  continuation?: string;
}): Promise<YtPlaylistResult> {
  const page = await call(() =>
    gateway().playlist(
      input.playlistId,
      input.continuation ? { continuation: input.continuation } : {},
    ),
  );
  return {
    playlistId: input.playlistId,
    title: page.playlist?.title ?? "",
    channelId: page.playlist?.channel?.channelId ?? null,
    channelName: page.playlist?.channel?.name ?? null,
    videos: page.videos.map(toUnifiedVideo),
    continuation: page.continuation ?? null,
  };
}

/** Channels the channel features on its home tab. */
export async function fetchFeaturedChannels(channelId: string) {
  const page = await call(() => gateway().channel(channelId));
  return page.channel?.featuredChannels.map(toUnifiedChannel) ?? [];
}

export async function fetchSearchSuggestions(q: string): Promise<string[]> {
  const query = q.trim();
  if (!query) return [];
  return call(() => gateway().suggestions(query));
}
