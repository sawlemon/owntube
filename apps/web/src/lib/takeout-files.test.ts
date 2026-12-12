import { describe, expect, it } from "vitest";
import {
  classifyTakeoutText,
  readTakeoutFile,
  readTakeoutZip,
} from "@/lib/takeout-files";

const HISTORY_JSON = JSON.stringify([
  {
    header: "YouTube",
    title: "Watched Never Gonna Give You Up",
    titleUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    time: "2026-01-01T10:00:00.000Z",
  },
]);
const SEARCH_JSON = JSON.stringify([
  {
    title: "Searched for cats",
    titleUrl: "https://www.youtube.com/results?search_query=cats",
  },
]);
const SUBS_CSV =
  "Channel Id,Channel Url,Channel Title\nUCuAXFkgsw1L7xaCfnd5JJOw,http://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw,Rick Astley\n";

async function deflateRaw(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A minimal zip: deflated entries, a central directory and its end record. */
async function zip(files: Record<string, string>): Promise<Blob> {
  const enc = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const raw = enc.encode(content);
    const data = await deflateRaw(raw);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, 8, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, raw.length, true);
    local.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(10, 8, true);
    dir.setUint32(20, data.length, true);
    dir.setUint32(24, raw.length, true);
    dir.setUint16(28, nameBytes.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const dirSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)]);
}

const ROOT = "Takeout/YouTube and YouTube Music";

describe("classifyTakeoutText", () => {
  it("recognises watch history JSON and HTML", () => {
    expect(classifyTakeoutText("watch-history.json", HISTORY_JSON)).toBe(
      "history",
    );
    expect(
      classifyTakeoutText(
        "watch-history.html",
        '<html><a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">x</a></html>',
      ),
    ).toBe("history");
  });

  it("recognises a subscription list, with or without its BOM", () => {
    expect(classifyTakeoutText("subscriptions.csv", SUBS_CSV)).toBe(
      "subscriptions",
    );
    expect(classifyTakeoutText("abonnements.csv", `\uFEFF${SUBS_CSV}`)).toBe(
      "subscriptions",
    );
  });

  it("rejects search history and unrelated files", () => {
    expect(classifyTakeoutText("search-history.json", SEARCH_JSON)).toBeNull();
    expect(classifyTakeoutText("notes.txt", "hello")).toBeNull();
    expect(classifyTakeoutText("playlist.csv", "Video Id\nabc")).toBeNull();
  });
});

describe("readTakeoutFile", () => {
  it("names the payload by the file's base name", async () => {
    const got = await readTakeoutFile(
      new Blob([SUBS_CSV]),
      "x/subscriptions.csv",
    );
    expect(got).toEqual({
      kind: "subscriptions",
      name: "subscriptions.csv",
      text: SUBS_CSV,
    });
  });
});

describe("readTakeoutZip", () => {
  it("pulls the history and subscriptions out of a Takeout zip", async () => {
    const file = await zip({
      [`${ROOT}/history/search-history.json`]: SEARCH_JSON,
      [`${ROOT}/history/watch-history.json`]: HISTORY_JSON,
      [`${ROOT}/subscriptions/subscriptions.csv`]: SUBS_CSV,
      [`${ROOT}/playlists/Watch later-videos.csv`]: "Video Id\nabc\n",
    });
    const got = await readTakeoutZip(file);
    expect(got.map((p) => [p.kind, p.name])).toEqual([
      ["history", "watch-history.json"],
      ["subscriptions", "subscriptions.csv"],
    ]);
    expect(got[0]?.text).toBe(HISTORY_JSON);
  });

  it("prefers JSON history when the export holds both formats", async () => {
    const file = await zip({
      [`${ROOT}/history/watch-history.html`]:
        '<html><a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">x</a></html>',
      [`${ROOT}/history/watch-history.json`]: HISTORY_JSON,
    });
    const got = await readTakeoutZip(file);
    expect(got.map((p) => p.name)).toEqual(["watch-history.json"]);
  });

  it("returns nothing for a zip without YouTube data", async () => {
    const file = await zip({ "Takeout/Drive/notes.txt": "hi" });
    expect(await readTakeoutZip(file)).toEqual([]);
  });

  it("explains a file that is not a zip", async () => {
    await expect(readTakeoutZip(new Blob(["not a zip"]))).rejects.toThrow(
      /complete \.zip/,
    );
  });
});
