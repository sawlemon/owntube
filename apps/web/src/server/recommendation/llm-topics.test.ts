import { describe, expect, it, vi } from "vitest";
import {
  buildDistillPrompt,
  distillTopics,
  llmConfigFromEnv,
  parseDistillAnswer,
} from "./llm-topics";

const input = {
  tags: [{ tag: "rust survival", videos: 4, channels: 2 }],
  categories: [{ category: "Gaming", videos: 9 }],
  titleTerms: ["dayz"],
  existingKeywords: ["gaming"],
};
const config = {
  baseUrl: "http://llm:8317/v1",
  model: "m",
  apiKey: "k",
  timeoutMs: 1000,
};

describe("llmConfigFromEnv", () => {
  it("is off unless a base URL and model are set", () => {
    expect(llmConfigFromEnv({})).toBeNull();
    expect(
      llmConfigFromEnv({ OWNTUBE_LLM_BASE_URL: "http://x/v1" }),
    ).toBeNull();
    expect(
      llmConfigFromEnv({
        OWNTUBE_LLM_BASE_URL: "http://x/v1/",
        OWNTUBE_LLM_MODEL: "gpt-6-luna",
      }),
    ).toEqual({
      baseUrl: "http://x/v1",
      model: "gpt-6-luna",
      apiKey: undefined,
      timeoutMs: 90_000,
    });
  });
});

describe("buildDistillPrompt", () => {
  it("sends counts only", () => {
    const prompt = buildDistillPrompt(input);
    expect(prompt).toContain("rust survival: 4 videos, 2 channels");
    expect(prompt).toContain("Gaming: 9");
    expect(prompt).toContain("Viewer's keywords already: gaming");
  });
});

describe("parseDistillAnswer", () => {
  it("cleans, dedupes and drops keywords the user has", () => {
    const answer = `Sure! {"topics":[{"topic":"Rust Survival","videos":4},{"topic":"rust survival","videos":2},{"topic":"gaming","videos":9},{"topic":"a very long topic that has too many words","videos":1},{"topic":"dayz","videos":"3"}]}`;
    expect(parseDistillAnswer(answer, ["Gaming"])).toEqual([
      { topic: "rust survival", videos: 4 },
      { topic: "dayz", videos: 3 },
    ]);
  });

  it("returns nothing for an answer it cannot read", () => {
    expect(parseDistillAnswer("no json here", [])).toEqual([]);
    expect(parseDistillAnswer('{"topics": "nope"}', [])).toEqual([]);
  });
});

describe("distillTopics", () => {
  it("posts an OpenAI-style chat request and reads the answer", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        choices: [
          { message: { content: '{"topics":[{"topic":"dayz","videos":3}]}' } },
        ],
      }),
    );
    const topics = await distillTopics(
      input,
      config,
      fetchImpl as unknown as typeof fetch,
    );
    expect(topics).toEqual([{ topic: "dayz", videos: 3 }]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://llm:8317/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer k",
    );
    expect(JSON.parse(String(init.body)).model).toBe("m");
  });

  it("throws when the model call fails", async () => {
    const fetchImpl = vi.fn(async () => new Response("down", { status: 503 }));
    await expect(
      distillTopics(input, config, fetchImpl as unknown as typeof fetch),
    ).rejects.toThrow(/503/);
  });
});
