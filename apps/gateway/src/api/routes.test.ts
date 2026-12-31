import type { Catalog } from "@owntube/youtube/catalog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRefusalDiagnostics } from "../refusal-diagnostics.ts";
import { apiRoutes } from "./routes.ts";

const KEY = "k".repeat(32);
const auth = { headers: { authorization: `Bearer ${KEY}` } };
const A = "aaaaaaaaaaa";
const B = "bbbbbbbbbbb";
const GONE = "ggggggggggg";

/**
 * A catalogue whose video pages and summaries carry the current `title`,
 * keeping full-page (`video`) and metadata-only (`summary`) calls apart.
 */
function fakeCatalog() {
  const state = {
    title: "v1",
    videoCalls: [] as Array<{
      id: string;
      priority: "interactive" | "background" | undefined;
    }>,
    summaryCalls: [] as string[],
    gate: undefined as Promise<void> | undefined,
    /** YouTube refusing this client for now ("try again later"). */
    refusing: false,
  };
  const fields = (id: string) => {
    if (id === GONE) throw new Error("This video is unavailable");
    return {
      videoId: id,
      title: `${id}:${state.title}`,
      thumbnails: [],
      live: "none" as const,
      isShort: false,
      unplayable: state.refusing
        ? {
            kind: "unplayable" as const,
            reason: "This content isn't available, try again later.",
          }
        : null,
    };
  };
  const catalog = {
    video: async (id: string, priority?: "interactive" | "background") => {
      state.videoCalls.push({ id, priority });
      await state.gate;
      return fields(id);
    },
    summary: async (id: string) => {
      state.summaryCalls.push(id);
      return fields(id);
    },
  } as unknown as Catalog;
  return { catalog, state };
}

async function titles(app: ReturnType<typeof apiRoutes>, ids: string[]) {
  const res = await app.request(`/api/videos?ids=${ids.join(",")}`, auth);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { videos: { title: string }[] };
  return body.videos.map((v) => v.title);
}

describe("/api/videos", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
  });
  afterEach(() => vi.useRealTimers());

  it("loads unseen ids through metadata-only summaries, never the player", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    expect(await titles(app, [B, GONE, A])).toEqual([`${B}:v1`, `${A}:v1`]);
    expect(state.summaryCalls.sort()).toEqual([A, B, GONE].sort());
    expect(state.videoCalls).toEqual([]);
  });

  it("serves a row on hand as it is: a list never refreshes it", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    await titles(app, [A]);
    vi.setSystemTime(3 * 24 * 60 * 60_000);
    state.title = "v2";
    expect(await titles(app, [A, B])).toEqual([`${A}:v1`, `${B}:v2`]);
    // Only the unseen id went to YouTube, now or later.
    await new Promise((r) => setTimeout(r, 10));
    expect(state.summaryCalls).toEqual([A, B]);
    expect(state.videoCalls).toEqual([]);
  });

  it("renews a row when its video page is loaded", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    await app.request(`/api/video/${A}`, auth);
    await titles(app, [A]);
    // The VOD page cache is 60 minutes.
    vi.setSystemTime(59 * 60_000);
    state.title = "v2";
    await app.request(`/api/video/${A}`, auth);
    expect(state.videoCalls).toHaveLength(1);
    vi.setSystemTime(61 * 60_000);
    await app.request(`/api/video/${A}`, auth);
    expect(state.videoCalls).toEqual([
      { id: A, priority: "interactive" },
      { id: A, priority: "interactive" },
    ]);
    expect(await titles(app, [A])).toEqual([`${A}:v2`]);
  });

  it("does not ask again for a video YouTube refused within the hour", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    await titles(app, [GONE]);
    await titles(app, [GONE]);
    expect(state.summaryCalls).toEqual([GONE]);
    vi.setSystemTime(61 * 60_000);
    await titles(app, [GONE]);
    expect(state.summaryCalls).toEqual([GONE, GONE]);
    expect(state.videoCalls).toEqual([]);
  });

  it("answers cache-only without reaching YouTube", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    const res = await app.request(`/api/videos?ids=${A}&cache=only`, auth);
    expect(await res.json()).toEqual({ videos: [] });
    expect(state.summaryCalls).toEqual([]);
    expect(state.videoCalls).toEqual([]);
  });

  it("never keeps a transient refusal: the last good page stands", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    const page = async () =>
      (await (await app.request(`/api/video/${A}`, auth)).json()) as {
        title: string;
        unplayable: unknown;
      };
    expect((await page()).unplayable).toBeNull();
    vi.setSystemTime(61 * 60_000);
    state.refusing = true;
    state.title = "v2";
    // Stale and refused: the good answer is served, nothing is stored.
    expect(await page()).toMatchObject({ title: `${A}:v1`, unplayable: null });
    state.refusing = false;
    expect(await page()).toMatchObject({ title: `${A}:v2`, unplayable: null });
  });

  it("passes a refusal through, uncached, when it has nothing better", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    state.refusing = true;
    const first = await app.request(`/api/video/${B}`, auth);
    expect(first.status).toBe(200);
    expect(
      ((await first.json()) as { unplayable: { kind: string } }).unplayable
        .kind,
    ).toBe("unplayable");
    state.refusing = false;
    const again = (await (
      await app.request(`/api/video/${B}`, auth)
    ).json()) as {
      unplayable: unknown;
    };
    expect(again.unplayable).toBeNull();
    expect(state.videoCalls).toEqual([
      { id: B, priority: "interactive" },
      { id: B, priority: "interactive" },
    ]);
  });

  it("accepts only interactive/background priority, defaulting to interactive", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    expect(
      (await app.request(`/api/video/${A}?priority=fast`, auth)).status,
    ).toBe(400);
    expect(state.videoCalls).toEqual([]);
    const C = "ccccccccccc";
    await app.request(`/api/video/${A}`, auth);
    await app.request(`/api/video/${B}?priority=background`, auth);
    await app.request(`/api/video/${C}?priority=interactive`, auth);
    expect(state.videoCalls.map((c) => c.priority)).toEqual([
      "interactive",
      "background",
      "interactive",
    ]);
  });

  it("fails background video loads closed during local refusal cooldown", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    state.refusing = true;
    // An interactive call with nothing cached passes the refusal through and
    // starts the gateway's local refusal cooldown.
    const first = await app.request(`/api/video/${B}`, auth);
    expect(first.status).toBe(200);
    expect(state.videoCalls).toHaveLength(1);
    // A background request with nothing cached must not ask upstream.
    const bg = await app.request(`/api/video/${A}?priority=background`, auth);
    expect(bg.status).toBe(200);
    const body = (await bg.json()) as {
      videoId: string;
      unplayable: { kind: string };
    };
    expect(body.videoId).toBe(A);
    expect(body.unplayable.kind).toBe("unplayable");
    expect(state.videoCalls).toHaveLength(1);
    // A list load during the cooldown asks nothing either.
    expect(await titles(app, [A])).toEqual([]);
    expect(state.summaryCalls).toEqual([]);
  });

  it("lets interactive video loads ask during local refusal cooldown", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    state.refusing = true;
    await app.request(`/api/video/${B}`, auth);
    state.refusing = false;
    const res = await app.request(`/api/video/${A}`, auth);
    expect(res.status).toBe(200);
    expect(
      ((await res.json()) as { unplayable: unknown }).unplayable,
    ).toBeNull();
    expect(state.videoCalls).toEqual([
      { id: B, priority: "interactive" },
      { id: A, priority: "interactive" },
    ]);
  });

  it("serves a cached video page during cooldown instead of asking", async () => {
    const { catalog, state } = fakeCatalog();
    const app = apiRoutes(catalog, KEY);
    await app.request(`/api/video/${A}`, auth);
    state.refusing = true;
    await app.request(`/api/video/${B}`, auth);
    const bg = await app.request(`/api/video/${A}?priority=background`, auth);
    expect(bg.status).toBe(200);
    expect(((await bg.json()) as { title: string }).title).toBe(`${A}:v1`);
    expect(state.videoCalls.map((c) => c.id)).toEqual([A, B]);
  });

  it("logs a refusal diagnostics line only when a refusal is returned, without any canary", async () => {
    resetRefusalDiagnostics();
    const { catalog, state } = fakeCatalog();
    const lines: string[] = [];
    const app = apiRoutes(catalog, KEY, undefined, undefined, undefined, (l) =>
      lines.push(l),
    );
    // A normal page logs nothing.
    await app.request(`/api/video/${A}`, auth);
    expect(lines).toEqual([]);
    // past TTL, a refusal with a stale page on hand serves the stale page:
    // nothing is returned but a cached success, so nothing is logged.
    vi.setSystemTime(61 * 60_000);
    state.refusing = true;
    const stale = await app.request(`/api/video/${A}`, auth);
    expect(((await stale.json()) as { title: string }).title).toBe(`${A}:v1`);
    expect(lines).toEqual([]);
    // Nothing on hand (B): the refusal itself is returned -> one line, and
    // the response contract is unchanged (the reason still goes to the API
    // caller, just never to the diagnostics sink).
    const refused = await app.request(`/api/video/${B}`, auth);
    expect(refused.status).toBe(200);
    expect(
      ((await refused.json()) as { unplayable: { reason: string } }).unplayable
        .reason,
    ).toContain("try again later");
    expect(lines).toEqual([
      JSON.stringify({
        event: "gateway_refusal",
        stage: "detail",
        category: "unplayable",
        origin: "gateway",
        priority: "interactive",
      }),
    ]);
    expect(lines[0]).not.toContain(B);
    expect(lines[0]).not.toContain("try again later");
    // The refusal started the cooldown: on a fresh app (nothing cached for
    // either id), a background ask with nothing on hand is answered from the
    // kept refusal without asking upstream, and that synthesized answer
    // logs with origin=cooldown.
    resetRefusalDiagnostics();
    const fresh = fakeCatalog();
    fresh.state.refusing = true;
    const freshLines: string[] = [];
    const freshApp = apiRoutes(
      fresh.catalog,
      KEY,
      undefined,
      undefined,
      undefined,
      (l) => freshLines.push(l),
    );
    await freshApp.request(`/api/video/${B}`, auth);
    expect(freshLines).toEqual([
      JSON.stringify({
        event: "gateway_refusal",
        stage: "detail",
        category: "unplayable",
        origin: "gateway",
        priority: "interactive",
      }),
    ]);
    const calls = fresh.state.videoCalls.length;
    const bg = await freshApp.request(
      `/api/video/${A}?priority=background`,
      auth,
    );
    expect(bg.status).toBe(200);
    expect(fresh.state.videoCalls).toHaveLength(calls);
    expect(freshLines[1]).toBe(
      JSON.stringify({
        event: "gateway_refusal",
        stage: "detail",
        category: "unplayable",
        origin: "cooldown",
        priority: "background",
      }),
    );
    expect(freshLines).toHaveLength(2);
  });
});
