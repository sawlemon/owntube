export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** 0 → "12am", 15 → "3pm". */
export function hourLabel(hour: number): string {
  const n = hour % 12 === 0 ? 12 : hour % 12;
  return `${n}${hour < 12 ? "am" : "pm"}`;
}

/** "2026-03-05" → "5 Mar 2026" (a calendar date, so no zone is involved). */
export function fmtDate(key: string, withYear = true): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).toLocaleDateString(
    "en-GB",
    {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
      ...(withYear ? { year: "numeric" } : {}),
    },
  );
}

/** A moment as a calendar date where the viewer is: "5 Mar 2026" (UTC for an unknown zone). */
export function fmtMoment(ms: number, timeZone: string): string {
  const build = (tz: string) =>
    new Date(ms).toLocaleDateString("en-GB", {
      timeZone: tz,
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  try {
    return build(timeZone);
  } catch {
    return build("UTC");
  }
}

/** "2026-03-01" → "Mar"; January also carries the year. */
export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  const name = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, 1)).toLocaleString(
    "en-GB",
    { timeZone: "UTC", month: "short" },
  );
  return m === 1 ? `${name} ${y}` : name;
}

export const pct = (share: number) => `${Math.round(share * 100)}%`;

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** "mini_player" → "Mini player". */
export function sentence(key: string): string {
  const s = key.replace(/[_-]+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** 75 → "1h 15m", 4.4 → "4m". */
export function minutes(m: number): string {
  return m >= 60
    ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m`
    : `${Math.round(m)}m`;
}

export const num = (n: number) => n.toLocaleString();
