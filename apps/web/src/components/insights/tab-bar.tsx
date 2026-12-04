"use client";

import { type KeyboardEvent, useEffect, useRef } from "react";
import { TABS, type TabId } from "@/components/insights/view-model";

export const tabDomId = (id: TabId) => `insights-tab-${id}`;
export const panelDomId = (id: TabId) => `insights-panel-${id}`;

/**
 * The tab chips. Arrow keys, Home and End move between them (and open them);
 * only the open one is in the tab order. On a narrow screen the row scrolls
 * sideways by itself, and the open chip is kept in view.
 */
export function TabBar({
  value,
  onChange,
}: {
  value: TabId;
  onChange: (id: TabId) => void;
}) {
  const list = useRef<HTMLDivElement>(null);

  // Keep the open chip in view inside the row, without moving the page.
  useEffect(() => {
    const row = list.current;
    const chip = row?.querySelector<HTMLElement>(`#${tabDomId(value)}`);
    if (!row || !chip) return;
    const left = chip.offsetLeft - 16;
    const right = chip.offsetLeft + chip.offsetWidth + 16;
    if (left < row.scrollLeft) row.scrollLeft = left;
    else if (right > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = right - row.clientWidth;
    }
  }, [value]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = TABS.findIndex((t) => t.id === value);
    let next = at;
    if (e.key === "ArrowRight") next = (at + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (at - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    else return;
    e.preventDefault();
    const tab = TABS[next];
    if (!tab) return;
    onChange(tab.id);
    list.current?.querySelector<HTMLElement>(`#${tabDomId(tab.id)}`)?.focus();
  };

  return (
    <div
      ref={list}
      role="tablist"
      aria-label="Your watching"
      onKeyDown={onKeyDown}
      className="flex gap-2 overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {TABS.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            id={tabDomId(t.id)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={panelDomId(t.id)}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.id)}
            className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--ring))] ${
              active
                ? "bg-[hsl(var(--foreground))] text-[hsl(var(--background))]"
                : "bg-[hsl(var(--muted))] text-[hsl(var(--foreground))] hover:bg-[hsl(var(--accent))]"
            }`}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
