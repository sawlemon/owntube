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
    <section className="ot-surface-card min-w-0 space-y-4 p-4 shadow-sm sm:p-5">
      <div className="space-y-1">
        <h2 className="text-base font-semibold sm:text-lg">{title}</h2>
        {hint ? (
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{hint}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** A legend entry: a coloured dot and what it means. */
export function Dot({
  colour,
  children,
}: {
  colour: string;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: colour }}
      />
      {children}
    </span>
  );
}

/** A row of legend entries. */
export function Legend({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
      {children}
    </div>
  );
}

/**
 * A rounded bar: `parts` are consecutive shares of the whole track (0–1), each
 * in its own colour, starting from the left.
 */
export function ShareBar({
  parts,
  height = "h-2.5",
}: {
  parts: readonly { share: number; colour: string }[];
  height?: string;
}) {
  return (
    <div
      className={`flex w-full overflow-hidden rounded-full bg-[hsl(var(--muted))] ${height}`}
    >
      {parts.map((p) => (
        <div
          key={p.colour}
          className="h-full"
          style={{
            width: `${Math.max(0, Math.min(1, p.share)) * 100}%`,
            backgroundColor: p.colour,
          }}
        />
      ))}
    </div>
  );
}
