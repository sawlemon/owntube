"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { trpc } from "@/trpc/react";

type Mode = "auto" | "comfort" | "explore";

const svg = (title: string, children: ReactNode) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <title>{title}</title>
    {children}
  </svg>
);

const MODES: { mode: Mode; label: string; hint: string; icon: ReactNode }[] = [
  {
    mode: "auto",
    label: "Auto",
    hint: "Follows how much you've been rewatching lately",
    icon: svg(
      "Auto",
      <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />,
    ),
  },
  {
    mode: "comfort",
    label: "Comfort",
    hint: "Mostly your favourites, the videos on repeat",
    icon: svg(
      "Comfort",
      <>
        <path d="M17 2l4 4-4 4" />
        <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
        <path d="M7 22l-4-4 4-4" />
        <path d="M21 13v1a4 4 0 0 1-4 4H3" />
      </>,
    ),
  },
  {
    mode: "explore",
    label: "Explore",
    hint: "Only videos you haven't watched",
    icon: svg(
      "Explore",
      <>
        <circle cx="12" cy="12" r="10" />
        <path d="M16.24 7.76l-2.12 6.36-6.36 2.12 2.12-6.36z" />
      </>,
    ),
  },
];

type HomeModeSwitchProps = {
  className?: string;
  /** Text labels at every width (Algorithm page, phones); otherwise from xl. */
  labels?: boolean;
};

/**
 * Auto / Comfort / Explore: how much of Home is favourites
 * (server/recommendation/home-mode.ts). Shown only when "Favourites on Home"
 * applies (rewatches on and that setting on). Changing it reloads Home.
 */
export function HomeModeSwitch({
  className,
  labels = false,
}: HomeModeSwitchProps) {
  const utils = trpc.useUtils();
  const authed = trpc.auth.session.useQuery().data?.authed ?? false;
  const state = trpc.playSessions.homeMode.useQuery(undefined, {
    enabled: authed,
    staleTime: 30_000,
  });
  const update = trpc.settings.update.useMutation({
    onMutate: async ({ homeMode }) => {
      await utils.playSessions.homeMode.cancel();
      const prev = utils.playSessions.homeMode.getData();
      if (prev && homeMode) {
        utils.playSessions.homeMode.setData(undefined, {
          ...prev,
          mode: homeMode,
        });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) utils.playSessions.homeMode.setData(undefined, ctx.prev);
    },
    onSettled: () =>
      Promise.all([
        utils.playSessions.homeMode.invalidate(),
        utils.settings.get.invalidate(),
        utils.feed.home.invalidate(),
      ]),
  });

  const data = state.data;
  if (!authed || !data?.enabled) return null;
  const autoPct = Math.round(data.autoShare * 100);

  return (
    <div
      role="radiogroup"
      aria-label="Home mode"
      className={cn(
        "ot-home-mode-switch inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[hsl(var(--muted)_/_0.6)] p-0.5",
        className,
      )}
    >
      {MODES.map((m) => {
        const active = data.mode === m.mode;
        const title =
          m.mode === "auto"
            ? `${m.hint} — about ${autoPct}% favourites right now`
            : m.hint;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a segmented control; buttons with role radio keep the pill styling.
          <button
            key={m.mode}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={m.label}
            title={title}
            disabled={update.isPending}
            onClick={() => {
              if (!active) update.mutate({ homeMode: m.mode });
            }}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
              active
                ? "bg-[hsl(var(--foreground))] text-[hsl(var(--background))]"
                : "text-[hsl(var(--foreground))] hover:bg-[hsl(var(--accent))]",
            )}
          >
            {m.icon}
            <span className={labels ? "inline" : "hidden xl:inline"}>
              {m.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
