import { z } from "zod";
import type {
  CategoryCount,
  TagCount,
} from "@/server/recommendation/tag-topics";

/**
 * Distills counted tags into a few interest topics with a chat model behind an
 * OpenAI-compatible API (on hplaptop: CLIProxyAPI serving GPT-6 Luna). Off
 * unless OWNTUBE_LLM_BASE_URL and OWNTUBE_LLM_MODEL are set.
 *
 * Only aggregates leave the server: tag and category counts, the title terms
 * already shown in the editor, and the user's current keywords. No video ids,
 * titles, channels or times.
 */

export type LlmConfig = {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs: number;
};

export type DistilledTopic = { topic: string; videos: number };

export type DistillInput = {
  tags: readonly TagCount[];
  categories: readonly CategoryCount[];
  titleTerms: readonly string[];
  existingKeywords: readonly string[];
};

/** Tags sent to the model, strongest first. */
export const LLM_MAX_TAGS = 250;
const MAX_TOPICS = 25;

export function llmConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): LlmConfig | null {
  const baseUrl = env.OWNTUBE_LLM_BASE_URL?.trim().replace(/\/+$/, "");
  const model = env.OWNTUBE_LLM_MODEL?.trim();
  if (!baseUrl || !model) return null;
  const timeout = Number.parseInt(env.OWNTUBE_LLM_TIMEOUT_MS || "", 10);
  return {
    baseUrl,
    model,
    apiKey: env.OWNTUBE_LLM_API_KEY?.trim() || undefined,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 90_000,
  };
}

const SYSTEM_PROMPT = `You turn a viewer's YouTube watch statistics into interest topics for a recommendation engine.
Each topic is used as a YouTube search query, so it must name what the videos are about.
Rules:
- 15 to 25 topics, most watched first.
- 1 to 4 words each, lowercase, in English unless the subject is a name.
- Merge spellings, plurals and near-duplicates ("dji osmo action 5", "osmo action" -> "dji osmo action").
- Prefer specific subjects (games, products, artists, hobbies, genres) over broad words like "funny" or "gameplay".
- Skip creator and channel names, clickbait, and anything already in the viewer's keywords.
- "videos" is your estimate of how many watched videos support the topic, from the counts given.
Answer with JSON only: {"topics":[{"topic":"...","videos":12}]}`;

export function buildDistillPrompt(input: DistillInput): string {
  const tags = input.tags
    .slice(0, LLM_MAX_TAGS)
    .map((t) => `${t.tag}: ${t.videos} videos, ${t.channels} channels`)
    .join("\n");
  const categories = input.categories
    .map((c) => `${c.category}: ${c.videos}`)
    .join("\n");
  return [
    `Tags on watched videos (creators' own boilerplate already removed):\n${tags || "(none)"}`,
    `YouTube categories of watched videos:\n${categories || "(none)"}`,
    `Frequent title terms: ${input.titleTerms.join(", ") || "(none)"}`,
    `Viewer's keywords already: ${input.existingKeywords.join(", ") || "(none)"}`,
  ].join("\n\n");
}

const answerSchema = z.object({
  topics: z.array(
    z.object({
      topic: z.string(),
      videos: z.coerce.number().catch(0),
    }),
  ),
});

/** The model's answer as clean topics: valid, short, deduped, none the user has. */
export function parseDistillAnswer(
  content: string,
  existingKeywords: readonly string[],
): DistilledTopic[] {
  const parsed = answerSchema.safeParse(jsonObjectIn(content));
  if (!parsed.success) return [];
  const seen = new Set(existingKeywords.map((k) => k.toLowerCase().trim()));
  const out: DistilledTopic[] = [];
  for (const t of parsed.data.topics) {
    const topic = t.topic.toLowerCase().replace(/\s+/g, " ").trim();
    const words = topic.split(" ").length;
    if (topic.length < 2 || topic.length > 40 || words > 4) continue;
    if (seen.has(topic)) continue;
    seen.add(topic);
    out.push({ topic, videos: Math.max(0, Math.round(t.videos)) });
    if (out.length >= MAX_TOPICS) break;
  }
  return out;
}

/** Asks the model; throws on a failed call, returns [] for an unusable answer. */
export async function distillTopics(
  input: DistillInput,
  config: LlmConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<DistilledTopic[]> {
  const content = await chat(
    config,
    SYSTEM_PROMPT,
    buildDistillPrompt(input),
    fetchImpl,
  );
  return content === null
    ? []
    : parseDistillAnswer(content, input.existingKeywords);
}

/** One chat completion: the answer's text, null when it has none; throws on a failed call. */
export async function chat(
  config: LlmConfig,
  system: string,
  user: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
    signal: AbortSignal.timeout(config.timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`topic model answered ${res.status}`);
  }
  const body = (await res.json()) as {
    choices?: { message?: { content?: unknown } }[];
  };
  const content = body.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : null;
}

/** The JSON object in a model's answer (models like to wrap it in prose). */
export function jsonObjectIn(content: string): unknown {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(content.slice(start, end + 1));
  } catch {
    return null;
  }
}
