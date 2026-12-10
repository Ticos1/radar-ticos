import { utcDay } from "../core/time";

/**
 * Atomically reserves `units` of a daily budget before calling an external API.
 * Returns false (and reserves nothing) when the budget would be exceeded.
 * A single conditional UPSERT is atomic in D1, so concurrent callers cannot
 * overspend. Reservations are kept even if the call fails: conservative by design.
 */
export async function reserveDailyCalls(
  db: D1Database,
  sourceId: string,
  operation: string,
  dailyLimit: number,
  now: Date,
  units = 0,
): Promise<boolean> {
  if (dailyLimit <= 0) return false;
  const day = utcDay(now);
  const res = await db
    .prepare(
      `INSERT INTO api_usage (source_id, operation, day, calls, units, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?5)
       ON CONFLICT(source_id, operation, day) DO UPDATE SET calls = calls + 1, units = units + excluded.units, updated_at = excluded.updated_at
       WHERE api_usage.calls < ?6`,
    )
    .bind(sourceId, operation, day, units, now.toISOString(), dailyLimit)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

/** Records usage without a limit (e.g. cheap calls tracked for visibility). */
export async function recordCalls(db: D1Database, sourceId: string, operation: string, now: Date, calls = 1, units = 0): Promise<void> {
  await db
    .prepare(
      `INSERT INTO api_usage (source_id, operation, day, calls, units, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(source_id, operation, day) DO UPDATE SET calls = calls + excluded.calls, units = units + excluded.units, updated_at = excluded.updated_at`,
    )
    .bind(sourceId, operation, utcDay(now), calls, units, now.toISOString())
    .run();
}

export async function usageToday(db: D1Database, sourceId: string, now: Date): Promise<Map<string, { calls: number; units: number }>> {
  const { results } = await db
    .prepare("SELECT operation, calls, units FROM api_usage WHERE source_id = ?1 AND day = ?2")
    .bind(sourceId, utcDay(now))
    .all<{ operation: string; calls: number; units: number }>();
  return new Map(results.map((r) => [r.operation, { calls: r.calls, units: r.units }]));
}
