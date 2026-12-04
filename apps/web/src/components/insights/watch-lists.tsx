"use client";

import Link from "next/link";
import { fmtDate, num, pct, plural } from "@/components/insights/format";
import { PALETTE } from "@/components/insights/palette";
import { Dot, Legend, ShareBar } from "@/components/insights/section";
import { useTip } from "@/components/insights/tooltip";
import { channelHref, watchHref } from "@/lib/yt-routes";
import type { Insights } from "@/server/play-sessions/insights";

const quiet = "text-[hsl(var(--muted-foreground))]";
const rowActive = "data-[tip-active=true]:bg-[hsl(var(--accent))]";

export function FavouritesList({ items }: { items: Insights["favourites"] }) {
  const tip = useTip();
  if (items.length === 0) {
    return (
      <p className={`text-sm ${quiet}`}>
        Nothing has been watched twice in this range. Videos you come back to
        will gather here.
      </p>
    );
  }
  return (
    <ol className="divide-y divide-[hsl(var(--border))]">
      {items.map((f, i) => (
        <li
          key={f.videoId}
          {...tip.bind(`fav:${f.videoId}`, {
            title: f.title,
            rows: [
              {
                label: "Sittings",
                value: num(f.sittings),
                colour: f.music ? PALETTE.songs : PALETTE.other,
              },
              {
                label: "Back about every",
                value: plural(f.medianGapDays, "day"),
              },
              { label: "Last watched", value: fmtDate(f.lastDate) },
            ],
            note: f.music ? "A song" : undefined,
          })}
          className={`flex items-start gap-3 px-1 py-2.5 ${rowActive}`}
        >
          <span
            aria-hidden="true"
            className="mt-1 h-8 w-1 shrink-0 rounded-full"
            style={{
              backgroundColor: f.music ? PALETTE.songs : PALETTE.other,
            }}
          />
          <span className={`w-5 shrink-0 pt-0.5 text-sm tabular-nums ${quiet}`}>
            {i + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <Link
              href={watchHref(f.videoId)}
              className="line-clamp-2 text-sm font-medium hover:underline"
            >
              {f.title}
            </Link>
            <p className={`text-xs ${quiet}`}>
              {f.channelName ? `${f.channelName} · ` : ""}
              {f.music ? "Song · " : ""}
              back about every {plural(f.medianGapDays, "day")} · last{" "}
              {fmtDate(f.lastDate)}
            </p>
          </div>
          <span className="shrink-0 pt-0.5 text-sm font-medium tabular-nums">
            {f.sittings}×
          </span>
        </li>
      ))}
    </ol>
  );
}

/** One bar a channel: its sittings, split into videos you'd watched before and new ones. */
export function ChannelsList({ items }: { items: Insights["channels"] }) {
  const tip = useTip();
  const max = Math.max(1, ...items.map((c) => c.sittings));
  if (items.length === 0) {
    return <p className={`text-sm ${quiet}`}>No channels in this range.</p>;
  }
  return (
    <div className="space-y-3">
      <ol className="space-y-1">
        {items.map((c, i) => {
          const repeats = Math.round(c.repeatShare * c.sittings);
          return (
            <li
              key={c.channelId}
              {...tip.bind(`chan:${c.channelId}`, {
                title: c.name,
                rows: [
                  { label: "Sittings", value: num(c.sittings) },
                  { label: "Different videos", value: num(c.videos) },
                  {
                    label: "Of videos watched before",
                    value: `${num(repeats)} (${pct(c.repeatShare)})`,
                    colour: PALETTE.repeat,
                  },
                ],
              })}
              className={`space-y-1 rounded-md px-1 py-1.5 ${rowActive}`}
            >
              <div className="flex items-baseline gap-2">
                <span className={`w-5 shrink-0 text-xs tabular-nums ${quiet}`}>
                  {i + 1}
                </span>
                <Link
                  href={channelHref(c.channelId)}
                  className="min-w-0 flex-1 truncate text-sm font-medium hover:underline"
                >
                  {c.name}
                </Link>
                <span className="shrink-0 text-sm tabular-nums">
                  {num(c.sittings)}
                </span>
              </div>
              <div className="pl-7">
                <div style={{ width: `${(c.sittings / max) * 100}%` }}>
                  <ShareBar
                    parts={[
                      { share: c.repeatShare, colour: PALETTE.repeat },
                      { share: 1 - c.repeatShare, colour: PALETTE.neutral },
                    ]}
                  />
                </div>
                <p className={`mt-0.5 text-xs ${quiet}`}>
                  {plural(c.videos, "video")} · {pct(c.repeatShare)} watched
                  before
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      <Legend>
        <Dot colour={PALETTE.repeat}>Videos you'd watched before</Dot>
        <Dot colour={PALETTE.neutral}>New to you</Dot>
        <span>Bar length is sittings.</span>
      </Legend>
    </div>
  );
}

export function ReplaySpread({ items }: { items: Insights["replaySpread"] }) {
  const tip = useTip();
  const total = items.reduce((s, b) => s + b.videos, 0);
  const max = Math.max(1, ...items.map((b) => b.videos));
  return (
    <ul className="space-y-1.5">
      {items.map((b) => (
        <li
          key={b.label}
          {...tip.bind(`spread:${b.label}`, {
            title: `Watched ${b.label.toLowerCase()}`,
            rows: [
              {
                label: "Videos",
                value: num(b.videos),
                colour: PALETTE.repeat,
              },
              {
                label: "Of all videos",
                value: total > 0 ? pct(b.videos / total) : "0%",
              },
            ],
          })}
          className={`grid grid-cols-[5rem_1fr_auto] items-center gap-3 rounded-md px-1 py-1 text-sm ${rowActive}`}
        >
          <span className={`text-xs sm:text-sm ${quiet}`}>{b.label}</span>
          <ShareBar
            parts={[{ share: b.videos / max, colour: PALETTE.repeat }]}
          />
          <span className="tabular-nums">
            {num(b.videos)}
            {total > 0 ? (
              <span className={quiet}> · {pct(b.videos / total)}</span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
