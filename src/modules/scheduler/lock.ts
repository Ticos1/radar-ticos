/**
 * Distributed lock in D1 preventing concurrent scans (cron + manual, or
 * overlapping retries). A single conditional UPSERT is atomic. The lock expires
 * automatically (TTL) so a crashed run cannot block future scans forever.
 */
const LOCK_KEY = "scan_lock";

export async function acquireScanLock(db: D1Database, runId: string, now: Date, ttlMs = 15 * 60_000): Promise<boolean> {
  const nowIso = now.toISOString();
  const value = JSON.stringify({ runId, expiresAt: new Date(now.getTime() + ttlMs).toISOString() });
  const res = await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
       WHERE json_extract(settings.value, '$.runId') IS NULL OR json_extract(settings.value, '$.expiresAt') < ?3`,
    )
    .bind(LOCK_KEY, value, nowIso)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function releaseScanLock(db: D1Database, runId: string, now: Date): Promise<void> {
  await db
    .prepare(`UPDATE settings SET value = ?1, updated_at = ?2 WHERE key = ?3 AND json_extract(value, '$.runId') = ?4`)
    .bind(JSON.stringify({ runId: null, expiresAt: null }), now.toISOString(), LOCK_KEY, runId)
    .run();
}
