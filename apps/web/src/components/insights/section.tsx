import type { ReactNode } from "react";

/** A titled card on the insights page. */
export function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="ot-surface-card min-w-0 space-y-4 p-5 shadow-sm">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        {hint ? (
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{hint}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** A thin bar showing `share` (0–1) of its track. */
export function ShareBar({
  share,
  tone = "primary",
}: {
  share: number;
  tone?: "primary" | "quiet";
}) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
      <div
        className={
          tone === "primary"
            ? "h-full rounded-full bg-[hsl(var(--primary))]"
            : "h-full rounded-full bg-[hsl(var(--muted-foreground))]/60"
        }
        style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }}
      />
    </div>
  );
}
