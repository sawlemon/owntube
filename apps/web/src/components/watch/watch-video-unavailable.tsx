type WatchVideoUnavailableProps = {
  title?: string;
  message: string;
  /** Official YouTube link for the outcome, when the video id is known. */
  watchHref?: string;
  /** YouTube refused OwnTube's request (bot check / rate limit), not the video itself. */
  blocked?: boolean;
  /**
   * A generic temporary answer evidencing neither a client block nor a
   * per-video restriction; neutral wording, no instance-health hints.
   */
  temporary?: boolean;
};

/**
 * YouTube refused this video outright (region block, private, removed) —
 * show YouTube's own reason where the player would be. Sibling of
 * WatchAgeRestricted; a different instance won't do better, so no
 * instance-health hints here. `blocked` covers an explicit refusal of
 * OwnTube's request (bot check, rate limit), which no automatic re-ask helps.
 * `temporary` covers a generic UNPLAYABLE answer with no such evidence.
 */
export function WatchVideoUnavailable({
  title,
  message,
  watchHref,
  blocked = false,
  temporary = false,
}: WatchVideoUnavailableProps) {
  return (
    <div className="ot-surface-card flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)_/_0.45)] px-6 py-10 text-center">
      <span className="rounded-md bg-[hsl(var(--primary)_/_0.15)] px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-[hsl(var(--primary))]">
        {blocked ? "Blocked" : "Unavailable"}
      </span>
      {title ? (
        <p className="m-0 max-w-xl text-lg font-semibold text-[hsl(var(--foreground))]">
          {title}
        </p>
      ) : null}
      <p className="m-0 max-w-lg text-sm text-[hsl(var(--muted-foreground))]">
        {message}
      </p>
      <p className="m-0 max-w-lg text-xs text-[hsl(var(--muted-foreground))]">
        {blocked
          ? "YouTube is refusing this request from OwnTube — retrying right away won't help. Try OwnTube again later, or watch it on YouTube."
          : temporary
            ? "YouTube isn't playing this video right now. Try OwnTube again later, or watch it on YouTube."
            : "This is YouTube's answer for this video — the uploader or YouTube restricts it, so switching instances won't help."}
      </p>
      {watchHref ? (
        <a
          href={watchHref}
          className="mt-1 inline-flex h-10 items-center justify-center rounded-[var(--radius-shell)] border border-[hsl(var(--border))] px-4 text-sm font-medium hover:bg-[hsl(var(--accent))] hover:text-[hsl(var(--accent-foreground))]"
        >
          Watch on YouTube
        </a>
      ) : null}
    </div>
  );
}
