import { YOUTUBE_DATA_POLICY } from "../../shared/domain";
import { DAY_MS } from "../core/time";

/**
 * YouTube API Services — Developer Policies III.E.4 (b, d):
 * Non-Authorized Data (everything we fetch with an API key) may be stored for at
 * most 30 calendar days; after that it must be refreshed or deleted. We use a
 * 29-day threshold as a safety margin (the cleanup runs once a day).
 */
export const YOUTUBE_RETENTION_DAYS = 29;
export const RETENTION_CHUNK = 200;

export function retentionCutoff(now: Date): string {
  return new Date(now.getTime() - YOUTUBE_RETENTION_DAYS * DAY_MS).toISOString();
}

export interface RetentionResult {
  metricsDeleted: number;
  discoveriesDeleted: number;
  rateLimitRowsDeleted: number;
  /** True when a chunk was full: call again (next scan step). */
  more: boolean;
}

/**
 * One bounded cleanup step:
 *  1. YouTube statistic snapshots observed more than 29 days ago;
 *  2. YouTube API rows whose API data was not refreshed for 29 days (snapshots
 *     and trend evidence go with them via ON DELETE CASCADE; saved ideas keep the
 *     owner's own notes with discovery_id set to NULL);
 *  3. expired rate-limit counters.
 * Rows that were manually imported (ingest_method = 'manual') are independent
 * evidence and are never touched here.
 */
export async function purgeExpiredYouTubeData(db: D1Database, now: Date, chunk = RETENTION_CHUNK): Promise<RetentionResult> {
  const cutoff = retentionCutoff(now);
  const [metrics, discoveries, limits] = await db.batch([
    db
      .prepare(
        `DELETE FROM discovery_metrics WHERE id IN (
           SELECT id FROM discovery_metrics WHERE data_policy = ?1 AND observed_at < ?2 LIMIT ?3)`,
      )
      .bind(YOUTUBE_DATA_POLICY, cutoff, chunk),
    db
      .prepare(
        `DELETE FROM discoveries WHERE id IN (
           SELECT id FROM discoveries
           WHERE data_policy = ?1 AND ingest_method = 'api' AND (api_refreshed_at IS NULL OR api_refreshed_at < ?2)
           LIMIT ?3)`,
      )
      .bind(YOUTUBE_DATA_POLICY, cutoff, chunk),
    db.prepare("DELETE FROM rate_limits WHERE rowid IN (SELECT rowid FROM rate_limits WHERE expires_at < ?1 LIMIT ?2)").bind(now.toISOString(), chunk),
  ]);
  const m = metrics!.meta.changes ?? 0;
  const d = discoveries!.meta.changes ?? 0;
  const r = limits!.meta.changes ?? 0;
  return { metricsDeleted: m, discoveriesDeleted: d, rateLimitRowsDeleted: r, more: m >= chunk || d >= chunk || r >= chunk };
}

/**
 * Deletes stored YouTube API rows for videos the API no longer returns
 * (deleted or made private), as required by III.E.4.b.
 */
export function deleteRemovedVideosStatements(db: D1Database, externalIds: string[]): D1PreparedStatement[] {
  if (externalIds.length === 0) return [];
  return [
    db
      .prepare(
        `DELETE FROM discoveries WHERE platform = 'youtube' AND data_policy = ?1 AND ingest_method = 'api'
           AND external_id IN (SELECT value FROM json_each(?2))`,
      )
      .bind(YOUTUBE_DATA_POLICY, JSON.stringify(externalIds)),
  ];
}
