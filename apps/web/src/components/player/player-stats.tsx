"use client";

import { type RefObject, useEffect, useState } from "react";
import { create } from "zustand";
import { qualityLabel } from "@/lib/quality-label";

/**
 * Stats for nerds: what the player is actually doing, for debugging playback.
 * Off by default; once switched on it stays on for every video until switched
 * off (this browser tab only).
 */
export const useStatsForNerds = create<{ on: boolean; toggle: () => void }>()(
  (set) => ({
    on: false,
    toggle: () => set((s) => ({ on: !s.on })),
  }),
);

/** What a playback engine can report beyond the <video> element itself. */
export type EngineStats = {
  /** "hls.js", "dash.js", "Native HLS", … */
  engine: string;
  /** Manifest (or stream) URL the engine loaded. */
  src?: string;
  /** Variant/representation URL, when it says more than the manifest (SABR). */
  renditionUrl?: string;
  width?: number;
  height?: number;
  frameRate?: number;
  videoCodec?: string;
  audioCodec?: string;
  /** Bitrate of the playing rendition. */
  bitrateKbps?: number;
  /** The engine's estimate of the connection's throughput. */
  bandwidthKbps?: number;
  /** "Auto" or "Manual" rendition choice, when the engine has ABR. */
  abr?: string;
  /** The tallest rendition this engine's manifest offers. */
  maxRendition?: { width: number; height: number; frameRate?: number };
};

const sources = new WeakMap<HTMLVideoElement, () => EngineStats>();

/**
 * Lets an engine hook describe itself for the overlay. Returns the unregister
 * function (a no-op if another engine has since registered on the element).
 */
export function registerStatsSource(
  video: HTMLVideoElement,
  read: () => EngineStats,
): () => void {
  sources.set(video, read);
  return () => {
    if (sources.get(video) === read) sources.delete(video);
  };
}

const lastErrors = new WeakMap<
  HTMLVideoElement,
  { text: string; at: number; time: number }
>();

/**
 * Notes a playback error on this element for the overlay ("Last error"),
 * with the video time it happened at.
 */
export function recordPlayerError(video: HTMLVideoElement, text: string) {
  lastErrors.set(video, {
    text: text.slice(0, 200),
    at: Date.now(),
    time: video.currentTime,
  });
}

/** What the engine playing on this element reports now, if one registered. */
export function readEngineStats(
  video: HTMLVideoElement,
): EngineStats | undefined {
  const read = sources.get(video);
  if (!read) return undefined;
  try {
    return read();
  } catch {
    return undefined; // an engine mid-teardown
  }
}

function readEngine(video: HTMLVideoElement, hasAudioEl: boolean): EngineStats {
  const engine = readEngineStats(video);
  if (engine) return engine;
  return {
    engine: hasAudioEl
      ? "Progressive (separate video + audio)"
      : "Progressive (muxed)",
    src: video.currentSrc,
  };
}

const READY_STATES = [
  "nothing",
  "metadata",
  "current data",
  "future data",
  "enough data",
];

function bufferAhead(video: HTMLVideoElement): number {
  const t = video.currentTime;
  const b = video.buffered;
  for (let i = 0; i < b.length; i++) {
    if (b.start(i) <= t + 0.25 && t <= b.end(i)) return b.end(i) - t;
  }
  return 0;
}

/** The path (and query) of a URL, without the host. */
function shortUrl(url: string | undefined): string {
  if (!url) return "–";
  if (url.startsWith("blob:")) return "blob (MSE)";
  try {
    const u = new URL(url, window.location.href);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

type Rendition = NonNullable<EngineStats["maxRendition"]>;

/**
 * The tallest rendition any engine has offered for a video this tab, so a
 * fallback engine with a shorter ladder (HLS is AVC-only, to 1080p) still
 * shows what the video itself goes up to.
 */
const maxSeen = new Map<string, Rendition>();

function rememberMax(videoId: string, r: Rendition | undefined) {
  const prev = maxSeen.get(videoId);
  if (r && (!prev || r.width * r.height > prev.width * prev.height)) {
    // Bounded: one entry per video watched in this tab.
    if (maxSeen.size >= 200) maxSeen.clear();
    maxSeen.set(videoId, r);
  }
  return maxSeen.get(videoId);
}

function renditionText(r: Rendition): string {
  return `${qualityLabel(r.width, r.height)}${r.frameRate && r.frameRate > 30 ? Math.round(r.frameRate) : ""} · ${r.width}×${r.height}`;
}

/** "2160p60 · 3840×2160", plus what this engine tops out at when that is lower. */
export function maxAvailableText(
  videoId: string,
  engineMax: Rendition | undefined,
): string {
  const max = rememberMax(videoId, engineMax);
  if (!max) return "–";
  const here =
    engineMax && engineMax.width * engineMax.height < max.width * max.height
      ? ` (this player: ${qualityLabel(engineMax.width, engineMax.height)})`
      : "";
  return `${renditionText(max)}${here}`;
}

function kbps(n: number | undefined): string {
  if (!n || !Number.isFinite(n) || n <= 0) return "–";
  return n >= 1000 ? `${(n / 1000).toFixed(2)} Mbps` : `${Math.round(n)} Kbps`;
}

export function statsRows(
  video: HTMLVideoElement,
  shell: HTMLElement,
  videoId: string,
): [string, string][] {
  const e = readEngine(video, Boolean(shell.querySelector("audio")));
  const urls = `${e.src ?? ""} ${e.renditionUrl ?? ""}`;
  const sabr = urls.includes("/sabr");
  const q = video.getVideoPlaybackQuality?.();
  const dpr = window.devicePixelRatio || 1;
  const rendition =
    e.width && e.height
      ? `${qualityLabel(e.width, e.height)} · ${e.width}×${e.height}${e.frameRate ? `@${Math.round(e.frameRate)}` : ""}`
      : "–";
  return [
    ["Video ID", videoId],
    ["Engine", `${e.engine}${sabr ? " · SABR" : ""}`],
    ["Source", shortUrl(e.src)],
    ...(e.renditionUrl
      ? ([["Rendition URL", shortUrl(e.renditionUrl)]] as [string, string][])
      : []),
    [
      "Viewport",
      `${shell.clientWidth}×${shell.clientHeight}${dpr !== 1 ? ` ×${dpr}` : ""}`,
    ],
    [
      "Decoded",
      video.videoWidth ? `${video.videoWidth}×${video.videoHeight}` : "–",
    ],
    ["Rendition", `${rendition}${e.abr ? ` (${e.abr})` : ""}`],
    ["Max available", maxAvailableText(videoId, e.maxRendition)],
    ["Codecs", [e.videoCodec, e.audioCodec].filter(Boolean).join(" / ") || "–"],
    ["Bitrate", kbps(e.bitrateKbps)],
    ["Connection", kbps(e.bandwidthKbps)],
    ["Buffer", `${bufferAhead(video).toFixed(1)} s`],
    [
      "Frames",
      q ? `${q.droppedVideoFrames} dropped of ${q.totalVideoFrames}` : "–",
    ],
    ...((): [string, string][] => {
      const err = lastErrors.get(video);
      if (!err) return [];
      const ago = Math.round((Date.now() - err.at) / 1000);
      const m = Math.floor(err.time / 60);
      const sec = Math.floor(err.time % 60)
        .toString()
        .padStart(2, "0");
      return [["Last error", `${err.text} (at ${m}:${sec}, ${ago} s ago)`]];
    })(),
    [
      "State",
      `${READY_STATES[video.readyState] ?? video.readyState}${video.paused ? ", paused" : ""} · ${video.playbackRate}×`,
    ],
  ];
}

/** Plain-text form of the stats panel (YouTube's Copy debug info). */
export function debugInfoText(
  shell: HTMLElement,
  videoId: string,
  extraLines: readonly string[] = [],
): string {
  const video = shell.querySelector("video");
  const rows = video
    ? statsRows(video, shell, videoId)
    : [["Video ID", videoId]];
  return [
    ...rows.map(([label, value]) => `${label}: ${value}`),
    ...extraLines,
  ].join("\n");
}

/** Copy YouTube-style debug info for the current playback. */
export async function copyDebugInfo(
  shell: HTMLElement,
  videoId: string,
  extraLines: readonly string[] = [],
): Promise<boolean> {
  const text = debugInfoText(shell, videoId, extraLines);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The overlay itself: polls once a second while shown. */
export function StatsForNerdsOverlay({
  shellRef,
  videoId,
}: {
  shellRef: RefObject<HTMLDivElement | null>;
  videoId: string;
}) {
  const on = useStatsForNerds((s) => s.on);
  const toggle = useStatsForNerds((s) => s.toggle);
  const [rows, setRows] = useState<[string, string][]>([]);

  useEffect(() => {
    if (!on) return;
    const tick = () => {
      const shell = shellRef.current;
      const video = shell?.querySelector("video");
      if (shell && video) setRows(statsRows(video, shell, videoId));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [on, shellRef, videoId]);

  if (!on) return null;
  return (
    <div
      // The panel takes pointer events inside its own bounds so it can scroll
      // and its text can be selected; taps outside it still reach the player.
      className="ot-hide-scrollbar absolute left-3 top-3 z-40 w-[min(32rem,calc(100%-1.5rem))] max-h-[calc(100%-1.25rem)] overflow-x-hidden overflow-y-auto rounded-[4px] bg-[rgba(28,28,28,0.8)] px-3 pb-2 pt-1.5 text-[11px] leading-[1.4] text-white shadow-lg"
    >
      {/* Sticky so the close control stays reachable while the rows scroll. */}
      <div className="sticky top-0 z-10 -mx-3 -mt-1.5 flex justify-end bg-[rgba(28,28,28,0.95)] px-3 pt-1.5">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
          aria-label="Close stats for nerds"
          className="flex h-10 w-10 items-center justify-center rounded text-xs text-white/80 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
        >
          [X]
        </button>
      </div>
      <table className="w-full table-fixed border-separate border-spacing-x-0">
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td className="w-[5.5rem] whitespace-nowrap pr-2 text-right align-top text-white/75">
                {label}
              </td>
              <td className="min-w-0 wrap-anywhere align-top">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
