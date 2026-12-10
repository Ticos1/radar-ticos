import { parseJson } from "./json";

export async function getSetting<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?1").bind(key).first<{ value: string }>();
  return row ? parseJson<T>(row.value, fallback) : fallback;
}

export async function putSetting(db: D1Database, key: string, value: unknown, now: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(key, JSON.stringify(value), now)
    .run();
}

/** Records that a market/category combination was actually searched (UTC timestamp). */
export async function markCoverage(db: D1Database, entries: string[], now: string): Promise<void> {
  if (entries.length === 0) return;
  const current = await getSetting<Record<string, string>>(db, "coverage", {});
  for (const e of entries) current[e] = now;
  await putSetting(db, "coverage", current, now);
}
