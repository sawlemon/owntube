/**
 * Interest keywords mined from watched titles, for the taste keyword editor
 * to offer as one-tap additions. Terms are ranked by how recently and how
 * widely they were watched: a term counts once per video, recent videos weigh
 * more, and a term spread over many channels beats one channel's series name.
 * Two- and three-word phrases replace the words they mostly appear in
 * ("dji osmo action" rather than "dji").
 */

/**
 * The fixed floor of words that say nothing about an interest: grammar and
 * the most common YouTube wording. Do not grow it by hand: other filler is
 * learned from the topic model (filler-terms.ts), which keeps up as tastes
 * and titles change.
 */
export const STOPWORDS: ReadonlySet<string> = new Set(
  `a an the and or but if then so of to in on at by for with from as is are was were be been
being it its this that these those i me my we our you your he she they them his her their what
which who whom how why when where all any both each few more most other some such no nor not only
own same than too very can will just don should now do does did doing have has had having am im
ive youre dont cant isnt wont didnt doesnt about above after again against before below between
down during into out over through under until up off once here there it's i'm that's what's
here's let's don't can't won't didn't isn't you're we're they're i've i'll official video videos
full episode ep part pt vs ft feat trailer short shorts live new best top first last ever every
one two three day days week year years time times get got make made making makes go going goes
gets really actually just like thing things way ways people guy guys man men woman women world
life real reaction react reacts review reviews highlights clip clips scene scenes song songs audio
lyric lyrics hd 4k version edit edition minutes hours mins hour minute vlog channel youtube series
season game games movie movies worst bad good better great funny funniest stupid crazy insane
amazing ultimate epic everything nothing something someone everyone tried try trying test tested
finally still much many lot big small little old young back need want know think see look watch
watched play played playing`.split(/\s+/),
);

const NGRAM_WEIGHT = [0, 1, 1.3, 1.5];
const MIN_VIDEOS = [0, 4, 3, 3];
const MIN_CHANNELS = [0, 3, 2, 2];
const HALF_LIFE_DAYS = 45;
/** A phrase in at least this share of a shorter pick's videos takes its place. */
const PHRASE_TAKES_OVER = 0.4;
/** A phrase in at least this share of a word's videos keeps the word out. */
const PHRASE_COVERS = 0.5;

/** A channel needs this many watched videos before its repeated terms count as boilerplate. */
const BOILERPLATE_MIN_VIDEOS = 3;

/** Other channels using a term that make it a shared subject rather than one channel's wording. */
const SHARED_BY_CHANNELS = 2;

/**
 * Whether a term on `withTerm` of a channel's `channelVideos` watched videos
 * is that channel's stock wording (its name in credits, its stock tags) rather
 * than a subject. Only a term the channel all but owns qualifies: "Sun
 * Pictures" in Sun TV's film-song titles, but not "Anirudh", credited there
 * too and used by `otherChannels` more. The bar is lower for channels watched
 * a lot: creators change their stock wording over the years (Call Me Kevin's
 * "kevin1811" tag is on 47 of 101), while a game or film they cover sits on a
 * handful of videos.
 */
export function isChannelBoilerplate(
  withTerm: number,
  channelVideos: number,
  otherChannels: number,
): boolean {
  if (otherChannels >= SHARED_BY_CHANNELS) return false;
  if (channelVideos < BOILERPLATE_MIN_VIDEOS) return false;
  const share = channelVideos >= 8 ? 0.25 : 0.5;
  return withTerm > share * channelVideos;
}

export type WatchedTitle = {
  title: string;
  channelName?: string | null;
  /** Unix seconds. */
  watchedAt: number;
};

export type KeywordSuggestion = {
  keyword: string;
  videos: number;
  channels: number;
};

function tokens(text: string): string[] {
  return (
    text
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, " ")
      .match(/[a-z][a-z0-9'+-]*[a-z0-9+]|[a-z]/g) ?? []
  );
}

function usable(
  word: string,
  channelWords: ReadonlySet<string>,
  filler: ReadonlySet<string>,
): boolean {
  return (
    word.length >= 3 &&
    !STOPWORDS.has(word) &&
    !filler.has(word) &&
    !/^\d+$/.test(word) &&
    !channelWords.has(word)
  );
}

function wordsOf(gram: string): string[] {
  return gram.split(" ");
}

function isSubset(a: readonly string[], b: readonly string[]): boolean {
  return a.every((w) => b.includes(w));
}

export function suggestKeywords(
  watched: readonly WatchedTitle[],
  opts: {
    now: number;
    exclude?: readonly string[];
    limit?: number;
    /** Terms the topic model judged filler (filler-terms.ts), on top of STOPWORDS. */
    filler?: ReadonlySet<string>;
  },
): KeywordSuggestion[] {
  const limit = opts.limit ?? 16;
  const filler = opts.filler ?? new Set<string>();
  const excluded = new Set(
    (opts.exclude ?? []).flatMap((k) => [k.toLowerCase().trim(), ...tokens(k)]),
  );
  const perVideo = watched.map((item) => {
    const channel = item.channelName ?? "";
    const channelWords = new Set(tokens(channel));
    const words = tokens(item.title);
    const ageDays = Math.max(0, (opts.now - item.watchedAt) / 86_400);
    const grams = new Set<string>();
    for (let n = 1; n <= 3; n++) {
      for (let i = 0; i + n <= words.length; i++) {
        const gram = words.slice(i, i + n);
        const joined = gram.join(" ");
        if (
          gram.every((w) => usable(w, channelWords, filler)) &&
          !filler.has(joined)
        )
          grams.add(joined);
      }
    }
    return { channel, grams, weight: 0.5 ** (ageDays / HALF_LIFE_DAYS) };
  });
  // A channel's stock title words ("| Sun Pictures" on Sun TV's film songs)
  // say who uploaded, not what it is about: they do not count for that channel.
  const perChannel = new Map<
    string,
    { videos: number; grams: Map<string, number> }
  >();
  const gramChannels = new Map<string, Set<string>>();
  for (const v of perVideo) {
    const ch = perChannel.get(v.channel) ?? { videos: 0, grams: new Map() };
    ch.videos += 1;
    for (const g of v.grams) {
      ch.grams.set(g, (ch.grams.get(g) ?? 0) + 1);
      const users = gramChannels.get(g) ?? new Set();
      users.add(v.channel);
      gramChannels.set(g, users);
    }
    perChannel.set(v.channel, ch);
  }
  const stats = new Map<
    string,
    { weight: number; channels: Set<string>; videos: number }
  >();
  for (const { channel, grams, weight } of perVideo) {
    const ch = perChannel.get(channel);
    for (const gram of grams) {
      const others = (gramChannels.get(gram)?.size ?? 1) - 1;
      if (
        ch &&
        isChannelBoilerplate(ch.grams.get(gram) ?? 0, ch.videos, others)
      ) {
        continue;
      }
      const s = stats.get(gram) ?? {
        weight: 0,
        channels: new Set(),
        videos: 0,
      };
      s.weight += weight;
      s.channels.add(channel);
      s.videos += 1;
      stats.set(gram, s);
    }
  }

  const candidates = new Map(
    [...stats].filter(([gram, s]) => {
      const n = wordsOf(gram).length;
      return (
        s.videos >= MIN_VIDEOS[n] &&
        s.channels.size >= MIN_CHANNELS[n] &&
        !excluded.has(gram) &&
        !wordsOf(gram).some((w) => excluded.has(w))
      );
    }),
  );
  const videosOf = (gram: string) => candidates.get(gram)?.videos ?? 0;

  // A phrase that explains most uses of a shorter term keeps that term out.
  const covered = new Set<string>();
  const longestFirst = [...candidates.keys()].sort(
    (a, b) => wordsOf(b).length - wordsOf(a).length,
  );
  for (const gram of longestFirst) {
    if (covered.has(gram)) continue;
    const words = wordsOf(gram);
    for (let n = 1; n < words.length; n++) {
      for (let i = 0; i + n <= words.length; i++) {
        const sub = words.slice(i, i + n).join(" ");
        if (
          candidates.has(sub) &&
          videosOf(gram) >= PHRASE_COVERS * videosOf(sub)
        ) {
          covered.add(sub);
        }
      }
    }
  }

  const score = (gram: string) => {
    const s = candidates.get(gram);
    if (!s) return 0;
    return (
      s.weight *
      Math.log(1 + s.channels.size) *
      NGRAM_WEIGHT[wordsOf(gram).length]
    );
  };
  const picked: string[] = [];
  for (const gram of [...candidates.keys()].sort(
    (a, b) => score(b) - score(a),
  )) {
    if (covered.has(gram)) continue;
    const words = wordsOf(gram);
    if (picked.some((p) => isSubset(words, wordsOf(p)))) continue;
    const shorter = picked.find((p) => isSubset(wordsOf(p), words));
    if (shorter) {
      if (videosOf(gram) >= PHRASE_TAKES_OVER * videosOf(shorter)) {
        picked[picked.indexOf(shorter)] = gram;
      }
      continue;
    }
    picked.push(gram);
    if (picked.length >= limit) break;
  }
  return picked.map((keyword) => {
    const s = candidates.get(keyword);
    return {
      keyword,
      videos: s?.videos ?? 0,
      channels: s?.channels.size ?? 0,
    };
  });
}
