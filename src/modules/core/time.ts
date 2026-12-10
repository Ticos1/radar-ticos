/** All persisted timestamps are ISO-8601 UTC strings. */
export function nowIso(clock: () => number = Date.now): string {
  return new Date(clock()).toISOString();
}

/** UTC calendar day (YYYY-MM-DD) for quota accounting. */
export function utcDay(date: Date | number = Date.now()): string {
  return new Date(date).toISOString().slice(0, 10);
}

/** Parses a date string and returns ISO UTC, or null when invalid/absent. */
export function toIsoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export const DAY_MS = 86_400_000;

export function daysBetween(a: string, b: string): number {
  return Math.abs(Date.parse(b) - Date.parse(a)) / DAY_MS;
}
