"use client";

import Link from "next/link";
import { useState } from "react";
import { trpc } from "@/trpc/react";

type ExportRow = Record<string, unknown>;

function toCsv(rows: readonly ExportRow[]): string {
  const first = rows[0];
  if (!first) return "";
  const cols = Object.keys(first);
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    cols.join(","),
    ...rows.map((r) => cols.map((c) => cell(r[c])).join(",")),
  ].join("\n");
}

function download(name: string, type: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * What the player has recorded about each sitting (play sessions), with a
 * download of all of it for analysing elsewhere.
 */
export function PlayLogPanel() {
  const utils = trpc.useUtils();
  const summary = trpc.playSessions.summary.useQuery();
  const [busy, setBusy] = useState<"csv" | "json" | null>(null);

  const exportAs = async (format: "csv" | "json") => {
    setBusy(format);
    try {
      const rows = await utils.playSessions.export.fetch();
      const day = new Date().toISOString().slice(0, 10);
      if (format === "csv") {
        download(`owntube-plays-${day}.csv`, "text/csv", toCsv(rows));
      } else {
        download(
          `owntube-plays-${day}.json`,
          "application/json",
          JSON.stringify(rows, null, 2),
        );
      }
    } finally {
      setBusy(null);
    }
  };

  const s = summary.data;
  return (
    <div className="space-y-3 rounded-[var(--radius-card)] border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">Play log</p>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          Every sitting with a video: when and on which device, how long and how
          much of it you watched, at what speed, seeks, pauses, buffering,
          captions, fullscreen and mini player, where you started it from, and
          which play of that video it was. Takeout imports add each watch
          YouTube listed (time only).
        </p>
        {s ? (
          <p className="text-sm">
            {s.sessions.toLocaleString()} sittings of{" "}
            {s.videos.toLocaleString()} videos ({s.live.toLocaleString()}{" "}
            recorded here)
            {s.firstMs
              ? `, since ${new Date(s.firstMs).toLocaleDateString()}`
              : ""}
            .
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href="/insights"
          className="rounded-full bg-[hsl(var(--primary))] px-3 py-1.5 text-sm font-medium text-[hsl(var(--primary-foreground))] hover:opacity-90"
        >
          See your watching
        </Link>
        <button
          type="button"
          disabled={busy !== null || !s?.sessions}
          onClick={() => void exportAs("csv")}
          className="rounded-full border border-[hsl(var(--border))] px-3 py-1.5 text-sm font-medium hover:bg-[hsl(var(--accent))] disabled:opacity-50"
        >
          {busy === "csv" ? "Preparing…" : "Download CSV"}
        </button>
        <button
          type="button"
          disabled={busy !== null || !s?.sessions}
          onClick={() => void exportAs("json")}
          className="rounded-full border border-[hsl(var(--border))] px-3 py-1.5 text-sm font-medium hover:bg-[hsl(var(--accent))] disabled:opacity-50"
        >
          {busy === "json" ? "Preparing…" : "Download JSON"}
        </button>
      </div>
    </div>
  );
}
