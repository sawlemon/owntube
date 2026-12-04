"use client";

import { moodColour } from "@/components/insights/palette";
import type { TabId } from "@/components/insights/view-model";
import type { InsightsSummary } from "@/server/play-sessions/insights-summary";

const quiet = "text-[hsl(var(--muted-foreground))]";

const MOOD_LABELS: Record<InsightsSummary["mood"], string> = {
  hyperfixation: "Hyperfixation",
  exploring: "Exploring",
  mixed: "Mixed",
};

export function SummarySkeleton() {
  return (
    <div
      className="ot-surface-card h-40 animate-pulse bg-[hsl(var(--muted))]"
      aria-busy="true"
    >
      <span className="sr-only">Writing a summary of your watching…</span>
    </div>
  );
}

/** The model's headline, mood and points about the range on screen. */
export function SummaryCard({
  summary,
  refreshing,
  onRefresh,
}: {
  summary: InsightsSummary;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const colour = moodColour(summary.mood);
  return (
    <section
      aria-label="Summary of your watching"
      className="ot-surface-card min-w-0 space-y-3 p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="min-w-0 flex-1 basis-60 text-base font-semibold sm:text-lg">
          {summary.headline}
        </h2>
        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"
          style={{ borderColor: colour, backgroundColor: `${colour}22` }}
        >
          <span
            aria-hidden="true"
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: colour }}
          />
          {MOOD_LABELS[summary.mood]}
        </span>
      </div>
      <ul className="list-disc space-y-1 pl-5 text-sm marker:text-[hsl(var(--muted-foreground))]">
        {summary.points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <div
        className={`flex items-center justify-between gap-3 text-xs ${quiet}`}
      >
        <span>Written by AI from your numbers</span>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="rounded-full border border-[hsl(var(--border))] px-3 py-1 font-medium transition-colors hover:bg-[hsl(var(--accent))] hover:text-[hsl(var(--foreground))] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[hsl(var(--ring))]"
        >
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>
    </section>
  );
}

/** The one-line note a tab carries above its charts. */
export function TabNote({
  summary,
  tab,
}: {
  summary: InsightsSummary | null | undefined;
  tab: TabId;
}) {
  const text = summary?.tabs[tab];
  if (!text) return null;
  return (
    <p
      className={`flex items-start gap-2 px-1 text-sm ${quiet}`}
      data-testid="tab-note"
    >
      <span
        aria-hidden="true"
        className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: moodColour(summary.mood) }}
      />
      <span>{text}</span>
    </p>
  );
}
