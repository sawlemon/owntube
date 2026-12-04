"use client";

import { useId, useRef } from "react";
import { type TipContent, useTip } from "@/components/insights/tooltip";

export type BarItem = {
  key: string;
  /** Stacked from the bottom; each a share (0–1) of the chart's height. */
  segments: { share: number; colour: string }[];
  /** A soft colour behind the whole column, to mark it out. */
  band?: string;
  tip: TipContent;
};

export type BarMark = {
  /** First and last bar index it covers. */
  from: number;
  to: number;
  colour: string;
  tip: TipContent;
};

/**
 * Vertical bars side by side, as wide as the space they are in. The pointer is
 * read over the whole chart, not each hair-thin bar: hover (mouse) or touch and
 * drag (finger) anywhere to get the exact figures for the bar under it.
 */
export function BarChart({
  items,
  label,
  ticks = [],
  marks = [],
  line,
  height = "h-40",
}: {
  items: readonly BarItem[];
  /** What the chart shows, for people who can't see it. */
  label: string;
  ticks?: { index: number; label: string }[];
  marks?: BarMark[];
  /** A dashed line at this share (0–1) of the height. */
  line?: { share: number; colour: string };
  height?: string;
}) {
  const id = useId();
  const tip = useTip();
  const plot = useRef<HTMLDivElement>(null);
  const n = Math.max(1, items.length);
  const gap = items.length > 60 ? "gap-px" : "gap-[3px]";

  const showAt = (clientX: number) => {
    const el = plot.current;
    if (!el || items.length === 0) return;
    const r = el.getBoundingClientRect();
    const i = Math.max(
      0,
      Math.min(
        items.length - 1,
        Math.floor(((clientX - r.left) / r.width) * n),
      ),
    );
    const item = items[i];
    const col = el.children[i];
    if (!item || !col) return;
    tip.show(
      col.querySelector("[data-bar]") ?? col,
      `${id}:${item.key}`,
      item.tip,
    );
  };

  return (
    <div className="space-y-1">
      <div
        ref={plot}
        role="img"
        aria-label={label}
        data-tip-chart=""
        className={`relative flex ${height} ${gap} select-none`}
        style={{ touchAction: "pan-y" }}
        onPointerDown={(e) => showAt(e.clientX)}
        onPointerMove={(e) => showAt(e.clientX)}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") tip.hide();
        }}
      >
        {items.map((it) => {
          const total = it.segments.reduce((s, p) => s + p.share, 0);
          return (
            <div
              key={it.key}
              className="relative flex h-full min-w-0 flex-1 items-end rounded-sm"
              style={it.band ? { backgroundColor: it.band } : undefined}
            >
              <div
                data-bar=""
                className="flex w-full flex-col-reverse overflow-hidden rounded-t-[3px] outline-offset-1 data-[tip-active=true]:outline data-[tip-active=true]:outline-1 data-[tip-active=true]:outline-[hsl(var(--foreground))]"
                style={{ height: `${Math.min(1, total) * 100}%` }}
              >
                {it.segments.map((s) => (
                  <div
                    key={s.colour}
                    className="w-full"
                    style={{
                      height: `${total > 0 ? (s.share / total) * 100 : 0}%`,
                      backgroundColor: s.colour,
                    }}
                  />
                ))}
              </div>
            </div>
          );
        })}
        {line ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-0 left-0 border-t border-dashed"
            style={{
              bottom: `${line.share * 100}%`,
              borderColor: line.colour,
            }}
          />
        ) : null}
      </div>
      <div className="h-px bg-[hsl(var(--border))]" />
      {marks.length > 0 ? (
        <div className="relative h-2.5">
          {marks.map((m) => (
            <Mark key={`${m.from}-${m.to}`} mark={m} n={n} id={id} />
          ))}
        </div>
      ) : null}
      {ticks.length > 0 ? (
        <div
          aria-hidden="true"
          className="relative h-4 overflow-hidden text-[10px] text-[hsl(var(--muted-foreground))]"
        >
          {ticks.map((t) => (
            <span
              key={t.index}
              className="absolute top-0 whitespace-nowrap"
              style={{ left: `${(t.index / n) * 100}%` }}
            >
              {t.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A stretch of bars underlined in a colour: a run of heavy days. */
function Mark({ mark, n, id }: { mark: BarMark; n: number; id: string }) {
  const tip = useTip();
  return (
    <div
      {...tip.bind(`${id}:mark:${mark.from}`, mark.tip)}
      className="absolute top-0.5 h-1.5 rounded-full data-[tip-active=true]:outline data-[tip-active=true]:outline-1 data-[tip-active=true]:outline-[hsl(var(--foreground))]"
      style={{
        left: `${(mark.from / n) * 100}%`,
        width: `${((mark.to - mark.from + 1) / n) * 100}%`,
        minWidth: 6,
        backgroundColor: mark.colour,
      }}
    />
  );
}
