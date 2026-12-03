import { STOPWORDS } from "@/server/recommendation/keyword-suggestions";

/**
 * Turns the YouTube tags of watched videos into a short list of what the user
 * is into. Creators stuff tags for reach: their own name in every spelling,
 * the same "funny | moments | gameplay | lets play" on every upload. So a tag
 * is dropped when it names the channel, when its channel puts it on most of
 * its videos, or when it says nothing on its own; what is left is weighted by
 * how recently and how widely it was watched.
 */

export type VideoTags = {
  channelId: string;
  channelName?: string | null;
  tags: readonly string[];
  category?: string | null;
  /** Unix seconds. */
  watchedAt: number;
};

export type TagCount = { tag: string; videos: number; channels: number };
export type CategoryCount = { category: string; videos: number };

const HALF_LIFE_DAYS = 45;
/** A channel needs this many watched videos before its repeated tags count as boilerplate. */
const BOILERPLATE_MIN_VIDEOS = 3;
/**
 * Share of a channel's videos a tag may appear on before it is that channel's
 * boilerplate. Lower for channels watched a lot: creators change their stock
 * tags over the years (Call Me Kevin's "kevin1811" is on 47 of 101), while a
 * game or topic they cover sits on a handful of videos.
 */
function boilerplateShare(channelVideos: number): number {
  return channelVideos >= 8 ? 0.25 : 0.5;
}
/** Categories that describe nothing (YouTube's catch-alls). */
const VAGUE_CATEGORIES = new Set(["people & blogs", "entertainment"]);

export function normalizeTag(tag: string): string {
  return tag.toLowerCase().replace(/[#"]/g, "").replace(/\s+/g, " ").trim();
}

/** Letters and digits only, to compare "choco taco" with "chocoTaco". */
function squash(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function namesChannel(
  tag: string,
  channelName: string | null | undefined,
): boolean {
  if (!channelName) return false;
  const t = squash(tag);
  const c = squash(channelName);
  if (t.length < 3 || c.length < 3) return false;
  return t.includes(c) || c.includes(t);
}

function saysNothing(tag: string): boolean {
  if (tag.length < 3 || tag.length > 40) return true;
  const words = tag.split(" ");
  return words.every((w) => STOPWORDS.has(w) || /^\d+$/.test(w));
}

export function countTags(
  videos: readonly VideoTags[],
  now: number,
): { tags: (TagCount & { weight: number })[]; categories: CategoryCount[] } {
  // Per channel: how many of its watched videos carry each tag.
  const perChannel = new Map<
    string,
    { videos: number; tags: Map<string, number> }
  >();
  const cleaned = videos.map((v) => {
    const tags = new Set(
      v.tags
        .map(normalizeTag)
        .filter((t) => !saysNothing(t) && !namesChannel(t, v.channelName)),
    );
    const ch = perChannel.get(v.channelId) ?? { videos: 0, tags: new Map() };
    ch.videos += 1;
    for (const t of tags) ch.tags.set(t, (ch.tags.get(t) ?? 0) + 1);
    perChannel.set(v.channelId, ch);
    return { ...v, tags };
  });
  const isBoilerplate = (channelId: string, tag: string) => {
    const ch = perChannel.get(channelId);
    if (!ch || ch.videos < BOILERPLATE_MIN_VIDEOS) return false;
    return (ch.tags.get(tag) ?? 0) > boilerplateShare(ch.videos) * ch.videos;
  };

  const tagStats = new Map<
    string,
    { weight: number; videos: number; channels: Set<string> }
  >();
  const categoryCounts = new Map<string, number>();
  for (const v of cleaned) {
    const weight =
      0.5 ** (Math.max(0, now - v.watchedAt) / 86_400 / HALF_LIFE_DAYS);
    for (const tag of v.tags) {
      if (isBoilerplate(v.channelId, tag)) continue;
      const s = tagStats.get(tag) ?? {
        weight: 0,
        videos: 0,
        channels: new Set(),
      };
      s.weight += weight;
      s.videos += 1;
      s.channels.add(v.channelId);
      tagStats.set(tag, s);
    }
    const category = v.category?.trim();
    if (category && !VAGUE_CATEGORIES.has(category.toLowerCase())) {
      categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);
    }
  }
  const tags = [...tagStats]
    .map(([tag, s]) => ({
      tag,
      videos: s.videos,
      channels: s.channels.size,
      weight: s.weight * Math.log(1 + s.channels.size),
    }))
    .sort((a, b) => b.weight - a.weight);
  const categories = [...categoryCounts]
    .map(([category, n]) => ({ category, videos: n }))
    .sort((a, b) => b.videos - a.videos);
  return { tags, categories };
}

/**
 * The counted tags as suggestions on their own (no model): tags seen on two
 * or more channels, and none that repeats a stronger pick ("tamil ukulele
 * tutorial" after "ukulele tutorial").
 */
export function localTagTopics(
  tags: readonly TagCount[],
  limit = 16,
): TagCount[] {
  const picked: TagCount[] = [];
  for (const t of tags) {
    if (t.channels < 2) continue;
    if (picked.some((p) => t.tag.includes(p.tag) || p.tag.includes(t.tag))) {
      continue;
    }
    picked.push(t);
    if (picked.length >= limit) break;
  }
  return picked;
}
