import Link from "next/link";
import { fmtDate, pct, plural } from "@/components/insights/format";
import { ShareBar } from "@/components/insights/section";
import { channelHref, watchHref } from "@/lib/yt-routes";
import type { Insights } from "@/server/play-sessions/insights";

const quiet = "text-[hsl(var(--muted-foreground))]";

export function FavouritesList({ items }: { items: Insights["favourites"] }) {
  if (items.length === 0) {
    return (
      <p className={`text-sm ${quiet}`}>
        Nothing has been watched twice yet. Videos you come back to will gather
        here.
      </p>
    );
  }
  return (
    <ol className="divide-y divide-[hsl(var(--border))]">
      {items.map((f, i) => (
        <li key={f.videoId} className="flex items-start gap-3 py-2.5">
          <span className={`w-6 shrink-0 pt-0.5 text-sm tabular-nums ${quiet}`}>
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

export function ChannelsList({ items }: { items: Insights["channels"] }) {
  const max = Math.max(1, ...items.map((c) => c.sittings));
  if (items.length === 0) {
    return <p className={`text-sm ${quiet}`}>No channels yet.</p>;
  }
  return (
    <ol className="space-y-3">
      {items.map((c) => (
        <li key={c.channelId} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3">
            <Link
              href={channelHref(c.channelId)}
              className="min-w-0 truncate text-sm font-medium hover:underline"
            >
              {c.name}
            </Link>
            <span className="shrink-0 text-sm tabular-nums">
              {c.sittings.toLocaleString()}
            </span>
          </div>
          <ShareBar share={c.sittings / max} />
          <p className={`text-xs ${quiet}`}>
            {plural(c.videos, "video")} · {pct(c.repeatShare)} of sittings were
            videos you'd watched before
          </p>
        </li>
      ))}
    </ol>
  );
}

export function ReplaySpread({ items }: { items: Insights["replaySpread"] }) {
  const total = items.reduce((s, b) => s + b.videos, 0);
  const max = Math.max(1, ...items.map((b) => b.videos));
  return (
    <ul className="space-y-2.5">
      {items.map((b) => (
        <li
          key={b.label}
          className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-3 text-sm"
        >
          <span className={quiet}>{b.label}</span>
          <ShareBar share={b.videos / max} />
          <span className="tabular-nums">
            {b.videos.toLocaleString()}
            {total > 0 ? (
              <span className={quiet}> · {pct(b.videos / total)}</span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
