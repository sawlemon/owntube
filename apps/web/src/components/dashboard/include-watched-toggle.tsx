"use client";

import { trpc } from "@/trpc/react";

/**
 * Algorithm setting: let the recommended feed bring back videos you finished
 * before, for people who rewatch favourites. About one slot in four becomes a
 * "Watch again" pick from history; videos watched in the last two days stay
 * out. Persists immediately; the recommendation caches are keyed on the flag,
 * so the change lands on the next feed load.
 */
export function IncludeWatchedToggle() {
  const utils = trpc.useUtils();
  const settings = trpc.settings.get.useQuery();
  const update = trpc.settings.update.useMutation({
    onSettled: () =>
      Promise.all([
        utils.settings.get.invalidate(),
        utils.feed.home.invalidate(),
      ]),
  });

  const checked = settings.data?.includeWatchedInRecommendations ?? false;
  const disabled = settings.isPending || update.isPending;

  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-[var(--radius-card)] border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
        checked={checked}
        disabled={disabled}
        onChange={(e) =>
          update.mutate({
            includeWatchedInRecommendations: e.currentTarget.checked,
          })
        }
      />
      <span className="space-y-1">
        <span className="block text-sm font-medium">
          Include videos I've already watched
        </span>
        <span className="block text-sm text-[hsl(var(--muted-foreground))]">
          Mix videos you finished before back into Recommended, about one in
          four, mostly from the channels you watch most. Anything watched in the
          last two days stays out.
        </span>
      </span>
    </label>
  );
}
