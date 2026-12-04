"use client";

import { RANGES, type RangeId } from "@/components/insights/view-model";

/** 30 days · 90 days · All, as a small segmented control. */
export function RangePicker({
  value,
  onChange,
}: {
  value: RangeId;
  onChange: (id: RangeId) => void;
}) {
  return (
    <fieldset className="m-0 flex self-start min-w-0 shrink-0 gap-0.5 rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-0.5">
      <legend className="sr-only">Date range</legend>
      {RANGES.map((r) => (
        <button
          key={r.id}
          type="button"
          aria-pressed={value === r.id}
          onClick={() => onChange(r.id)}
          className={`rounded-full px-3.5 py-1 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[hsl(var(--ring))] ${
            value === r.id
              ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
              : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--accent))] hover:text-[hsl(var(--foreground))]"
          }`}
        >
          {r.label}
        </button>
      ))}
    </fieldset>
  );
}
