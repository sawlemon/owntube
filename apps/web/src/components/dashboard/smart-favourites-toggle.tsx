"use client";

import { trpc } from "@/trpc/react";

/**
 * Algorithm setting, under "Include videos I've already watched": with it on,
 * rewatches are only videos you have come back to before, each when it is due
 * by your own rhythm, one slot in five (server/recommendation/favourites.ts).
 * Off brings back the earlier mix. Shown only while rewatches are on.
 */
export function SmartFavouritesToggle() {
  const utils = trpc.useUtils();
  const settings = trpc.settings.get.useQuery();
  const update = trpc.settings.update.useMutation({
    onSettled: () =>
      Promise.all([
        utils.settings.get.invalidate(),
        utils.feed.home.invalidate(),
      ]),
  });

  if (!settings.data?.includeWatchedInRecommendations) return null;
  const checked = settings.data.smartFavourites ?? true;
  const disabled = settings.isPending || update.isPending;

  return (
    <label className="ml-7 flex cursor-pointer items-start gap-3 rounded-[var(--radius-card)] border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
        checked={checked}
        disabled={disabled}
        onChange={(e) =>
          update.mutate({ smartFavourites: e.currentTarget.checked })
        }
      />
      <span className="space-y-1">
        <span className="block text-sm font-medium">Favourites on Home</span>
        <span className="block text-sm text-[hsl(var(--muted-foreground))]">
          Only bring back videos you've already come back to — songs on repeat,
          the videos you keep rewatching — each when it's due by your own
          rhythm, about one in five (how often you rewatch). Everything else
          you've watched stays out. Turn off for the earlier mix: any finished
          video from the channels you watch most, about one in four.
        </span>
      </span>
    </label>
  );
}
