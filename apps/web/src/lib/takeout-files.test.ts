import { describe, expect, it } from "vitest";
import {
  extractTakeout,
  readTakeoutFile,
  readTakeoutZip,
  TakeoutTooLargeError,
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
    header: "YouTube",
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

const HISTORY_HTML = `<html><body><div class="outer-cell"><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">Watched <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">Never Gonna Give You Up</a><br><a href="https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw">Rick Astley</a><br>1 Jan 2026, 10:00:00 CET<br></div><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1 mdl-typography--text-right"></div></div><p>private footer</p></body></html>`;

describe("extractTakeout", () => {
  it("rebuilds a watch history from its YouTube records only", () => {
    const withExtras = JSON.stringify([
      {
        ...JSON.parse(HISTORY_JSON)[0],
        products: ["YouTube"],
        details: [{ name: "From Google Ads" }],
      },
      {
        header: "Maps",
        titleUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        time: "2026-01-01T00:00:00Z",
      },
    ]);
    const got = extractTakeout("watch-history.json", withExtras);
    expect(got?.kind).toBe("history");
    expect(got?.count).toBe(1);
    expect(JSON.parse(got?.chunks[0] ?? "")).toEqual([
      {
        titleUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        time: "2026-01-01T10:00:00.000Z",
        title: "Watched Never Gonna Give You Up",
      },
    ]);
  });

  it("leaves out records without a date", () => {
    const got = extractTakeout(
      "watch-history.json",
      JSON.stringify([
        ...JSON.parse(HISTORY_JSON),
        {
          header: "YouTube",
          titleUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        },
      ]),
    );
    expect(got?.count).toBe(1);
    expect(got?.undated).toBe(1);
  });

  it("keeps only the record cells of an HTML history", () => {
    const got = extractTakeout("watch-history.html", HISTORY_HTML);
    expect(got?.kind).toBe("history");
    expect(got?.count).toBe(1);
    expect(got?.chunks[0]).toMatch(/^<div class="content-cell/);
    expect(got?.chunks[0]).not.toContain("private footer");
  });

  it("skips HTML cells the server can't import (no channel link)", () => {
    const cell = `<div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">Watched <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">x</a><br>1 Jan 2026<br></div>`;
    expect(
      extractTakeout("watch-history.html", `<html>${cell}</html>`),
    ).toBeNull();
  });

  it("has nothing to send when no record has a date", () => {
    const got = extractTakeout(
      "watch-history.json",
      JSON.stringify([
        {
          header: "YouTube",
          titleUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        },
      ]),
    );
    expect(got?.chunks).toEqual([]);
    expect(got?.count).toBe(0);
    expect(got?.undated).toBe(1);
  });

  it("splits a long history into several requests", () => {
    const many = Array.from({ length: 5001 }, (_, i) => ({
      header: "YouTube",
      titleUrl: `https://www.youtube.com/watch?v=${String(i).padStart(11, "x")}`,
      time: "2026-01-01T00:00:00Z",
    }));
    const got = extractTakeout("watch-history.json", JSON.stringify(many));
    expect(got?.chunks).toHaveLength(2);
    expect(got?.chunkIds.map((ids) => ids.length)).toEqual([5000, 1]);
    expect(got?.count).toBe(5001);
  });

  it("reduces a subscription list to channel ids, with or without its BOM", () => {
    const got = extractTakeout("abonnements.csv", `\uFEFF${SUBS_CSV}`);
    expect(got?.kind).toBe("subscriptions");
    expect(got?.count).toBe(1);
    expect(got?.chunks[0]).not.toContain("Rick Astley");
  });

  it("sends nothing for a document that merely links to YouTube", () => {
    expect(
      extractTakeout(
        "notes.html",
        '<html><p>My diary. Watch this: <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">x</a></p></html>',
      ),
    ).toBeNull();
    expect(
      extractTakeout(
        "notes.json",
        JSON.stringify([
          { note: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
        ]),
      ),
    ).toBeNull();
    expect(extractTakeout("search-history.json", SEARCH_JSON)).toBeNull();
    expect(extractTakeout("notes.txt", "hello")).toBeNull();
    expect(extractTakeout("playlist.csv", "Video Id\nabc")).toBeNull();
  });
});

describe("readTakeoutFile", () => {
  it("names the payload by the file's base name", async () => {
    const got = await readTakeoutFile(
      new Blob([SUBS_CSV]),
      "x/subscriptions.csv",
    );
    expect(got?.name).toBe("subscriptions.csv");
  });

  it("says when a file is over the size limit", async () => {
    const big = { size: 300 * 1024 * 1024 } as Blob;
    await expect(readTakeoutFile(big, "watch-history.json")).rejects.toThrow(
      TakeoutTooLargeError,
    );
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
    const { payloads: got } = await readTakeoutZip(file);
    expect(got.map((p) => [p.kind, p.name])).toEqual([
      ["history", "watch-history.json"],
      ["subscriptions", "subscriptions.csv"],
    ]);
    expect(got[0]?.count).toBe(1);
  });

  it("prefers JSON history when the export holds both formats", async () => {
    const file = await zip({
      [`${ROOT}/history/watch-history.html`]:
        '<html><a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">x</a></html>',
      [`${ROOT}/history/watch-history.json`]: HISTORY_JSON,
    });
    const { payloads: got } = await readTakeoutZip(file);
    expect(got.map((p) => p.name)).toEqual(["watch-history.json"]);
  });

  it("returns nothing for a zip without YouTube data", async () => {
    const file = await zip({ "Takeout/Drive/notes.txt": "hi" });
    expect(await readTakeoutZip(file)).toEqual({ payloads: [], problems: [] });
  });

  it("keeps the subscriptions when the history is unreadable", async () => {
    const file = await zip({
      [`${ROOT}/history/watch-history.json`]: HISTORY_JSON,
      [`${ROOT}/subscriptions/subscriptions.csv`]: SUBS_CSV,
    });
    // Corrupt the history entry's compression method in its local header.
    const bytes = new Uint8Array(await file.arrayBuffer());
    bytes[8] = 99;
    const dir = new DataView(bytes.buffer);
    const dirAt = dir.getUint32(bytes.length - 6, true);
    dir.setUint16(dirAt + 10, 99, true);
    const { payloads, problems } = await readTakeoutZip(new Blob([bytes]));
    expect(payloads.map((p) => p.kind)).toEqual(["subscriptions"]);
    expect(problems).toEqual([
      "watch-history.json uses an unsupported compression.",
    ]);
  });

  it("explains a file that is not a zip", async () => {
    await expect(readTakeoutZip(new Blob(["not a zip"]))).rejects.toThrow(
      /complete \.zip/,
    );
  });
});
