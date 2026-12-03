import { eq } from "drizzle-orm";
import { z } from "zod";
import { logger } from "@/lib/logger";
import type { AppDb } from "@/server/db/client";
import { termVerdicts, users } from "@/server/db/schema";
import { suggestKeywords } from "@/server/recommendation/keyword-suggestions";
import {
  chat,
  jsonObjectIn,
  type LlmConfig,
} from "@/server/recommendation/llm-topics";
import { countTags } from "@/server/recommendation/tag-topics";
import {
  loadWatchedVideoTopics,
  titledVideos,
} from "@/server/recommendation/topic-inputs";

/**
 * Filler terms learned from the topic model. STOPWORDS is a fixed list of
 * grammar and the most common YouTube wording; everything else that says
 * nothing about an interest ("gameplay", "weird", "pictures") is decided by
 * the model, a few dozen terms at a time, and remembered: each term is asked
 * about once, and both verdicts are kept. Without a model only STOPWORDS
 * applies.
 *
 * Only the terms themselves are sent, never counts, videos, channels or times.
 */

/** Terms asked about per model call. */
const BATCH = 120;
/** Fewer new terms than this wait for more. */
const MIN_NEW_TERMS = 10;
/** Terms gathered per user each run, strongest first. */
const CANDIDATES_PER_USER = { titles: 60, tags: 150 };
/** Between two runs that asked the model. */
const MIN_INTERVAL_SEC = 6 * 60 * 60;

let lastAskedAt = 0;

export function loadFillerTerms(db: AppDb): Set<string> {
  return new Set(
    db
      .select({ term: termVerdicts.term })
      .from(termVerdicts)
      .where(eq(termVerdicts.filler, 1))
      .all()
      .map((r) => r.term),
  );
}

const SYSTEM_PROMPT = `You sort words and short phrases taken from YouTube video titles and tags.
A term is "topic" when it names something a person can be interested in: a game, product, brand, artist, actor, film, show, sport, hobby, skill, place, genre or subject ("dayz", "dji osmo action", "anirudh", "ukulele", "rust survival").
A term is "filler" when it says nothing about what the video is about on its own: formats and video words ("gameplay", "review", "trailer", "lyric video"), reactions and adjectives ("weird", "insane", "funny moments"), generic words ("pictures", "beginner", "car" is a topic but "drive" alone is filler), production credits and studio names, and clickbait.
Answer with JSON only: {"filler":["..."],"topic":["..."]}, using the terms exactly as given.`;

const answerSchema = z.object({
  filler: z.array(z.string()).catch([]),
  topic: z.array(z.string()).catch([]),
});

/** The model's verdicts on `terms`; terms it left out or made up are dropped. */
export function parseVerdicts(
  content: string,
  terms: readonly string[],
): Map<string, boolean> {
  const asked = new Set(terms);
  const parsed = answerSchema.safeParse(jsonObjectIn(content));
  const out = new Map<string, boolean>();
  if (!parsed.success) return out;
  for (const t of parsed.data.topic) {
    const term = t.toLowerCase().trim();
    if (asked.has(term)) out.set(term, false);
  }
  // Filler wins when the model lists a term in both.
  for (const t of parsed.data.filler) {
    const term = t.toLowerCase().trim();
    if (asked.has(term)) out.set(term, true);
  }
  return out;
}

export async function classifyTerms(
  terms: readonly string[],
  config: LlmConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<Map<string, boolean>> {
  const content = await chat(
    config,
    SYSTEM_PROMPT,
    `Terms:\n${terms.join("\n")}`,
    fetchImpl,
  );
  return content === null ? new Map() : parseVerdicts(content, terms);
}

/** Terms the suggestions would show (or feed the model) that have no verdict yet. */
export function undecidedTerms(db: AppDb, now: number): string[] {
  const decided = new Set(
    db
      .select({ term: termVerdicts.term })
      .from(termVerdicts)
      .all()
      .map((r) => r.term),
  );
  const filler = loadFillerTerms(db);
  const out = new Set<string>();
  for (const { id } of db.select({ id: users.id }).from(users).all()) {
    const { videos } = loadWatchedVideoTopics(db, id);
    for (const s of suggestKeywords(titledVideos(videos), {
      now,
      filler,
      limit: CANDIDATES_PER_USER.titles,
    })) {
      out.add(s.keyword);
    }
    for (const t of countTags(videos, now, filler).tags.slice(
      0,
      CANDIDATES_PER_USER.tags,
    )) {
      out.add(t.tag);
    }
  }
  return [...out].filter((t) => !decided.has(t));
}

export function saveVerdicts(
  db: AppDb,
  verdicts: ReadonlyMap<string, boolean>,
  now: number,
): void {
  for (const [term, filler] of verdicts) {
    const row = { filler: filler ? 1 : 0, decidedAt: now };
    db.insert(termVerdicts)
      .values({ term, ...row })
      .onConflictDoUpdate({ target: termVerdicts.term, set: row })
      .run();
  }
}

/**
 * Asks the model about new terms, at most every few hours and only when
 * enough have piled up. Returns how many terms were decided, and how many of
 * them are filler.
 */
export async function refreshFillerTerms(
  db: AppDb,
  config: LlmConfig | null,
  opts: { now?: number; fetchImpl?: typeof fetch; force?: boolean } = {},
): Promise<{ decided: number; filler: number }> {
  const none = { decided: 0, filler: 0 };
  if (!config) return none;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  if (!opts.force && now - lastAskedAt < MIN_INTERVAL_SEC) return none;
  const terms = undecidedTerms(db, now);
  if (terms.length < MIN_NEW_TERMS) return none;
  lastAskedAt = now;
  let decided = 0;
  let filler = 0;
  for (let i = 0; i < terms.length; i += BATCH) {
    const batch = terms.slice(i, i + BATCH);
    try {
      const verdicts = await classifyTerms(batch, config, opts.fetchImpl);
      saveVerdicts(db, verdicts, now);
      decided += verdicts.size;
      for (const v of verdicts.values()) if (v) filler += 1;
    } catch (error) {
      logger.warn("topics.filler_classify_failed", {
        message: error instanceof Error ? error.message : String(error),
      });
      break;
    }
  }
  return { decided, filler };
}
