/**
 * Finds the two files OwnTube imports in whatever a user drops after a Google
 * Takeout export: the export's .zip itself, or the files from inside it
 * (watch-history.json / .html and subscriptions.csv). Runs in the browser; the
 * zip is read with File.slice and DecompressionStream, so only the entries we
 * need are ever loaded, even from a multi-gigabyte export.
 */

export type TakeoutKind = "history" | "subscriptions";

/**
 * What goes to the server: only the Takeout records themselves, rebuilt from
 * the file, never the file as it was. A history is split into chunks so a
 * decade of watching doesn't travel as one request.
 */
export type TakeoutPayload = {
  kind: TakeoutKind;
  /** Where it came from, for display ("watch-history.json"). */
  name: string;
  chunks: string[];
  /** The video or channel ids each chunk carries, to count what was saved. */
  chunkIds: string[][];
  /** Distinct videos or channels in it. */
  count: number;
  /** History entries left out because Takeout gave them no date. */
  undated: number;
};

/** The most we read of one file; a watch history this big is decades long. */
export const MAX_ENTRY_BYTES = 256 * 1024 * 1024;
/** Records per import request. */
const CHUNK = 5000;

export class TakeoutTooLargeError extends Error {
  constructor(name: string, bytes: number) {
    super(
      `${baseName(name)} is ${Math.round(bytes / 1024 / 1024)} MB, more than the ${MAX_ENTRY_BYTES / 1024 / 1024} MB this import reads.`,
    );
    this.name = "TakeoutTooLargeError";
  }
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function isHistoryName(path: string): boolean {
  const name = baseName(path).toLowerCase();
  if (/search|comment|live-chat|chat|music-library/.test(name)) return false;
  return /watch|visionnage|wiedergabe|reproducci|visualiza|kijk|weergave/.test(
    name,
  );
}

function isSubscriptionsName(path: string): boolean {
  return /subscri|abonnement|abonnier|suscrip|inscri|abonnee/i.test(
    baseName(path),
  );
}

function chunked<T>(
  items: readonly T[],
  wrap: (part: T[]) => string,
  idOf: (item: T) => string,
): { chunks: string[]; chunkIds: string[][]; count: number } {
  const chunks: string[] = [];
  const chunkIds: string[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) {
    const part = items.slice(i, i + CHUNK);
    chunks.push(wrap(part));
    chunkIds.push(part.map(idOf));
  }
  return { chunks, chunkIds, count: new Set(items.map(idOf)).size };
}

const WATCH_ID = /youtube\.com\/watch\?v=([\w-]{11})|youtu\.be\/([\w-]{11})/;
const CHANNEL_ID = /youtube\.com\/channel\/(UC[\w-]{22})/;

type HistoryEntry = {
  title?: string;
  titleUrl: string;
  subtitles?: { name: string; url: string }[];
  time: string;
};

/**
 * A Takeout watch-history.json: the records YouTube wrote ("header":
 * "YouTube", a watch link, a date), with every other field dropped.
 */
function historyFromJson(text: string): HistoryEntry[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const out: HistoryEntry[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.header !== "string" || !/youtube/i.test(o.header)) continue;
    if (typeof o.titleUrl !== "string" || !WATCH_ID.test(o.titleUrl)) continue;
    const time = typeof o.time === "string" ? o.time : "";
    const entry: HistoryEntry = { titleUrl: o.titleUrl, time };
    if (typeof o.title === "string") entry.title = o.title;
    const sub = Array.isArray(o.subtitles) ? o.subtitles[0] : undefined;
    if (sub && typeof sub === "object") {
      const { name, url } = sub as Record<string, unknown>;
      if (typeof name === "string" && typeof url === "string") {
        entry.subtitles = [{ name, url }];
      }
    }
    out.push(entry);
  }
  return out;
}

/** The record cells of a Takeout watch-history.html, and nothing around them. */
const HTML_CELL =
  /<div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">[\s\S]*?<\/div>/g;

/**
 * Cells the server will import: a watch link first, then the channel link
 * (server/trpc/routers/takeout.ts skips cells with fewer than two links).
 */
function historyFromHtml(text: string): string[] {
  return [...text.matchAll(HTML_CELL)]
    .map((m) => m[0])
    .filter((cell) => {
      const links = [...cell.matchAll(/<a href="([^"]+)">/g)];
      return links.length >= 2 && WATCH_ID.test(links[0]?.[1] ?? "");
    });
}

function videoIdOf(text: string): string {
  const m = text.match(WATCH_ID);
  return m?.[1] ?? m?.[2] ?? "";
}

/**
 * The Takeout records in a file, or null when it holds none: a watch history
 * as YouTube writes it (JSON or HTML), or a subscription list. Anything else,
 * a note with a YouTube link in it included, is not sent anywhere.
 */
export function extractTakeout(
  name: string,
  text: string,
): TakeoutPayload | null {
  const body = text.replace(/^\uFEFF/, "");
  const head = body.trimStart();
  const display = baseName(name);
  if (head.startsWith("[")) {
    const entries = historyFromJson(head);
    if (!entries || entries.length === 0) return null;
    // Without a date a record can't be told apart from a later import of it.
    const dated = entries.filter((e) => Number.isFinite(Date.parse(e.time)));
    return {
      kind: "history",
      name: display,
      ...chunked(
        dated,
        (part) => JSON.stringify(part),
        (e) => videoIdOf(e.titleUrl),
      ),
      undated: entries.length - dated.length,
    };
  }
  if (head.startsWith("<")) {
    const cells = historyFromHtml(head);
    if (cells.length === 0) return null;
    return {
      kind: "history",
      name: display,
      ...chunked(cells, (part) => part.join("\n"), videoIdOf),
      undated: 0,
    };
  }
  const lines = head.split(/\r?\n/);
  const firstLine = lines[0] ?? "";
  if (!/channel/i.test(firstLine) && !isSubscriptionsName(name)) return null;
  const ids = new Set<string>();
  for (const line of lines) {
    const id = line.match(CHANNEL_ID)?.[1];
    if (id) ids.add(id);
  }
  if (ids.size === 0) return null;
  return {
    kind: "subscriptions",
    name: display,
    ...chunked(
      [...ids],
      (part) =>
        [
          "Channel Id,Channel Url,Channel Title",
          ...part.map((id) => `${id},https://www.youtube.com/channel/${id},`),
        ].join("\n"),
      (id) => id,
    ),
    undated: 0,
  };
}

/** A plain file the user dropped, or null when it holds no Takeout records. */
export async function readTakeoutFile(
  file: Blob,
  name: string,
): Promise<TakeoutPayload | null> {
  if (file.size > MAX_ENTRY_BYTES)
    throw new TakeoutTooLargeError(name, file.size);
  return extractTakeout(name, await file.text());
}

export function isZipName(name: string): boolean {
  return /\.zip$/i.test(name);
}

type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
};

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

async function bytesAt(file: Blob, start: number, end: number) {
  return new DataView(await file.slice(start, end).arrayBuffer());
}

function u64(view: DataView, at: number): number {
  return Number(view.getBigUint64(at, true));
}

/** The central directory's offset and size, following zip64 when needed. */
async function centralDirectory(
  file: Blob,
): Promise<{ offset: number; size: number }> {
  const tailStart = Math.max(0, file.size - (65_535 + 22));
  const tail = await bytesAt(file, tailStart, file.size);
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) !== EOCD) continue;
    const size = tail.getUint32(i + 12, true);
    const offset = tail.getUint32(i + 16, true);
    if (offset !== 0xffffffff && size !== 0xffffffff) return { offset, size };
    const locatorAt = i - 20;
    if (locatorAt < 0 || tail.getUint32(locatorAt, true) !== ZIP64_LOCATOR) {
      break;
    }
    const z64At = u64(tail, locatorAt + 8);
    const z64 = await bytesAt(file, z64At, z64At + 56);
    if (z64.getUint32(0, true) !== ZIP64_EOCD) break;
    return { offset: u64(z64, 48), size: u64(z64, 40) };
  }
  throw new Error("This doesn't look like a complete .zip file.");
}

function readEntries(dir: DataView): ZipEntry[] {
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  let at = 0;
  while (at + 46 <= dir.byteLength && dir.getUint32(at, true) === CENTRAL) {
    const nameLen = dir.getUint16(at + 28, true);
    const extraLen = dir.getUint16(at + 30, true);
    const commentLen = dir.getUint16(at + 32, true);
    const name = decoder.decode(
      new Uint8Array(dir.buffer, dir.byteOffset + at + 46, nameLen),
    );
    const entry: ZipEntry = {
      name,
      method: dir.getUint16(at + 10, true),
      compressedSize: dir.getUint32(at + 20, true),
      size: dir.getUint32(at + 24, true),
      localOffset: dir.getUint32(at + 42, true),
    };
    // Zip64 extra field: the 0xffffffff values follow, in this order.
    let extra = at + 46 + nameLen;
    const extraEnd = extra + extraLen;
    while (extra + 4 <= extraEnd) {
      const id = dir.getUint16(extra, true);
      const len = dir.getUint16(extra + 2, true);
      if (id === 0x0001) {
        let p = extra + 4;
        if (entry.size === 0xffffffff) {
          entry.size = u64(dir, p);
          p += 8;
        }
        if (entry.compressedSize === 0xffffffff) {
          entry.compressedSize = u64(dir, p);
          p += 8;
        }
        if (entry.localOffset === 0xffffffff) entry.localOffset = u64(dir, p);
      }
      extra += 4 + len;
    }
    entries.push(entry);
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function entryText(file: Blob, entry: ZipEntry): Promise<string> {
  const header = await bytesAt(file, entry.localOffset, entry.localOffset + 30);
  if (header.getUint32(0, true) !== LOCAL) {
    throw new Error(`Could not read ${baseName(entry.name)} from the .zip.`);
  }
  const dataAt =
    entry.localOffset +
    30 +
    header.getUint16(26, true) +
    header.getUint16(28, true);
  const data = file.slice(dataAt, dataAt + entry.compressedSize);
  if (entry.method === 0) {
    if (data.size > MAX_ENTRY_BYTES) {
      throw new TakeoutTooLargeError(entry.name, data.size);
    }
    return data.text();
  }
  if (entry.method !== 8) {
    throw new Error(`${baseName(entry.name)} uses an unsupported compression.`);
  }
  const reader = data
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // The size in the directory could lie: count what is actually inflated.
    bytes += value.byteLength;
    if (bytes > MAX_ENTRY_BYTES) {
      await reader.cancel();
      throw new TakeoutTooLargeError(entry.name, bytes);
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export type TakeoutZipResult = {
  payloads: TakeoutPayload[];
  /** Entries that couldn't be used, each with why; the others still are. */
  problems: string[];
};

/**
 * The watch history and subscription list inside a Takeout .zip. Entries are
 * picked by name first (cheap), then confirmed by content; a split export may
 * hold only one of them, or neither. Each entry is read and reduced to its
 * records before the next is opened, and one bad entry doesn't sink the rest.
 */
export async function readTakeoutZip(file: Blob): Promise<TakeoutZipResult> {
  const { offset, size } = await centralDirectory(file);
  const entries = readEntries(await bytesAt(file, offset, offset + size));
  const candidates = entries.filter(
    (e) =>
      !e.name.endsWith("/") &&
      ((/\.csv$/i.test(e.name) && isSubscriptionsName(e.name)) ||
        (/\.(json|html)$/i.test(e.name) && isHistoryName(e.name))),
  );
  // Prefer JSON history over HTML when both are present (it names channels).
  candidates.sort(
    (a, b) => Number(/\.html$/i.test(a.name)) - Number(/\.html$/i.test(b.name)),
  );
  const found = new Map<TakeoutKind, TakeoutPayload>();
  const problems: string[] = [];
  for (const entry of candidates) {
    const kind = /\.csv$/i.test(entry.name) ? "subscriptions" : "history";
    if (found.has(kind)) continue;
    try {
      if (entry.size > MAX_ENTRY_BYTES) {
        throw new TakeoutTooLargeError(entry.name, entry.size);
      }
      const payload = extractTakeout(entry.name, await entryText(file, entry));
      if (payload) found.set(payload.kind, payload);
    } catch (e) {
      problems.push(
        e instanceof Error
          ? e.message
          : `Couldn't read ${baseName(entry.name)}.`,
      );
    }
  }
  return { payloads: [...found.values()], problems };
}
