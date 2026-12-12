/**
 * Finds the two files OwnTube imports in whatever a user drops after a Google
 * Takeout export: the export's .zip itself, or the files from inside it
 * (watch-history.json / .html and subscriptions.csv). Runs in the browser; the
 * zip is read with File.slice and DecompressionStream, so only the entries we
 * need are ever loaded, even from a multi-gigabyte export.
 */

export type TakeoutKind = "history" | "subscriptions";

export type TakeoutPayload = {
  kind: TakeoutKind;
  /** Where it came from, for display ("watch-history.json"). */
  name: string;
  text: string;
};

/** Bigger entries are not a watch history or a subscription list. */
const MAX_ENTRY_BYTES = 256 * 1024 * 1024;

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

/**
 * What a file holds, judged by its content (the name only breaks ties): a
 * Takeout watch history lists video links, a subscription list channel links.
 * Search history has the same shape as watch history but links to searches.
 */
export function classifyTakeoutText(
  name: string,
  text: string,
): TakeoutKind | null {
  const head = text.replace(/^\uFEFF/, "").trimStart();
  const lower = name.toLowerCase();
  if (
    lower.endsWith(".csv") ||
    (!head.startsWith("[") && !head.startsWith("<"))
  ) {
    const firstLine = head.split(/\r?\n/, 1)[0] ?? "";
    const channelLinks = /youtube\.com\/channel\/UC[\w-]{22}/.test(head);
    const channelHeader =
      /channel/i.test(firstLine) || isSubscriptionsName(name);
    return channelLinks && channelHeader ? "subscriptions" : null;
  }
  if (head.startsWith("[") || head.startsWith("<")) {
    if (!/youtube\.com\/watch\?v=|youtu\.be\//.test(head)) return null;
    if (isHistoryName(name)) return "history";
    // Unknown name: a watch history has far more video links than searches.
    const videos = head.match(/watch\?v=/g)?.length ?? 0;
    const searches = head.match(/search_query=/g)?.length ?? 0;
    return videos > searches ? "history" : null;
  }
  return null;
}

/** A plain file the user dropped, or null when it is not one we import. */
export async function readTakeoutFile(
  file: Blob,
  name: string,
): Promise<TakeoutPayload | null> {
  if (file.size > MAX_ENTRY_BYTES) return null;
  const text = await file.text();
  const kind = classifyTakeoutText(name, text);
  return kind ? { kind, name: baseName(name), text } : null;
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
  if (entry.method === 0) return data.text();
  if (entry.method !== 8) {
    throw new Error(`${baseName(entry.name)} uses an unsupported compression.`);
  }
  const stream = data
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .pipeThrough(new TextDecoderStream());
  let text = "";
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += value;
  }
  return text;
}

/**
 * The watch history and subscription list inside a Takeout .zip. Entries are
 * picked by name first (cheap), then confirmed by content; a split export may
 * hold only one of them, or neither.
 */
export async function readTakeoutZip(file: Blob): Promise<TakeoutPayload[]> {
  const { offset, size } = await centralDirectory(file);
  const entries = readEntries(await bytesAt(file, offset, offset + size));
  const candidates = entries.filter(
    (e) =>
      !e.name.endsWith("/") &&
      e.size <= MAX_ENTRY_BYTES &&
      /\.(json|html|csv)$/i.test(e.name) &&
      ((/\.csv$/i.test(e.name) && isSubscriptionsName(e.name)) ||
        (/\.(json|html)$/i.test(e.name) && isHistoryName(e.name))),
  );
  // Prefer JSON history over HTML when both are present (it names channels).
  candidates.sort(
    (a, b) => Number(/\.html$/i.test(a.name)) - Number(/\.html$/i.test(b.name)),
  );
  const found = new Map<TakeoutKind, TakeoutPayload>();
  for (const entry of candidates) {
    const text = await entryText(file, entry);
    const kind = classifyTakeoutText(entry.name, text);
    if (kind && !found.has(kind)) {
      found.set(kind, { kind, name: baseName(entry.name), text });
    }
  }
  return [...found.values()];
}
