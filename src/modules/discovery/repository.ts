import type { DiscoveryDto, MetricValues } from "../../shared/api";
import type { Category, Country } from "../../shared/domain";
import { newId } from "../core/ids";
import { parseJson } from "../core/json";
import { hasAnyMetric, type DiscoveryInput } from "./types";

export interface UpsertResult {
  created: number;
  updated: number;
  metricSnapshots: number;
  /** Map normalizedUrl -> discovery id (for every input). */
  ids: Map<string, { id: string; created: boolean }>;
}

interface ExistingRow {
  id: string;
  normalized_url: string;
  platform: string;
  external_id: string | null;
}

const dedupKey = (platform: string, externalId: string | null) => (externalId ? `${platform}:${externalId}` : null);

/**
 * Inserts or updates discoveries with deduplication by normalized URL and by
 * (platform, external_id). Uses a single lookup query and one D1 batch, to stay
 * well within the per-invocation query limits of the free plan.
 */
export async function upsertDiscoveries(db: D1Database, inputs: DiscoveryInput[], now: string): Promise<UpsertResult> {
  const result: UpsertResult = { created: 0, updated: 0, metricSnapshots: 0, ids: new Map() };
  if (inputs.length === 0) return result;

  // 1) Deduplicate inside the incoming batch itself.
  const unique: DiscoveryInput[] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    const k1 = input.normalizedUrl;
    const k2 = dedupKey(input.platform, input.externalId);
    if (seen.has(k1) || (k2 && seen.has(k2))) continue;
    seen.add(k1);
    if (k2) seen.add(k2);
    unique.push(input);
  }

  // 2) Find what already exists.
  const urls = unique.map((i) => i.normalizedUrl);
  const extKeys = unique.map((i) => dedupKey(i.platform, i.externalId)).filter((k): k is string => k !== null);
  const { results } = await db
    .prepare(
      `SELECT id, normalized_url, platform, external_id FROM discoveries
       WHERE normalized_url IN (SELECT value FROM json_each(?1))
          OR (external_id IS NOT NULL AND platform || ':' || external_id IN (SELECT value FROM json_each(?2)))`,
    )
    .bind(JSON.stringify(urls), JSON.stringify(extKeys))
    .all<ExistingRow>();
  const byUrl = new Map<string, ExistingRow>();
  const byExt = new Map<string, ExistingRow>();
  for (const row of results) {
    byUrl.set(row.normalized_url, row);
    const k = dedupKey(row.platform, row.external_id);
    if (k) byExt.set(k, row);
  }

  // 3) Build one batch of statements.
  const statements: D1PreparedStatement[] = [];
  for (const input of unique) {
    const k = dedupKey(input.platform, input.externalId);
    const existing = byUrl.get(input.normalizedUrl) ?? (k ? byExt.get(k) : undefined);
    const metricsAt = input.metricsObservedAt ?? now;
    const withMetrics = hasAnyMetric(input.metrics);
    let id: string;
    if (existing) {
      id = existing.id;
      result.updated++;
      // Keep manually curated classification (COALESCE keeps existing non-null values).
      statements.push(
        db
          .prepare(
            `UPDATE discoveries SET
               title_original = ?1,
               description_original = COALESCE(?2, description_original),
               author_name = COALESCE(author_name, ?3),
               author_id = COALESCE(author_id, ?4),
               country = COALESCE(country, ?5),
               country_basis = COALESCE(country_basis, ?6),
               language = COALESCE(language, ?7),
               category = COALESCE(category, ?8),
               published_at = COALESCE(published_at, ?9),
               license_info = COALESCE(?10, license_info),
               external_id = COALESCE(external_id, ?11),
               metrics_updated_at = CASE WHEN ?12 IS NOT NULL THEN ?12 ELSE metrics_updated_at END,
               updated_at = ?13
             WHERE id = ?14`,
          )
          .bind(
            input.title,
            input.description,
            input.authorName,
            input.authorId,
            input.country,
            input.countryBasis,
            input.language,
            input.category,
            input.publishedAt,
            input.licenseInfo,
            input.externalId,
            withMetrics ? metricsAt : null,
            now,
            id,
          ),
      );
    } else {
      id = newId();
      result.created++;
      statements.push(
        db
          .prepare(
            `INSERT INTO discoveries (
               id, source_id, platform, external_id, url, normalized_url, title_original, description_original,
               author_name, author_id, country, country_basis, language, category, published_at, discovered_at,
               metrics_updated_at, license_info, confidence, evidence_notes, ingest_method, is_demo, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?16, ?16)`,
          )
          .bind(
            id,
            input.sourceId,
            input.platform,
            input.externalId,
            input.url,
            input.normalizedUrl,
            input.title,
            input.description,
            input.authorName,
            input.authorId,
            input.country,
            input.countryBasis,
            input.language,
            input.category,
            input.publishedAt,
            now,
            withMetrics ? metricsAt : null,
            input.licenseInfo,
            input.confidence,
            JSON.stringify(input.evidence),
            input.ingestMethod,
            input.isDemo ? 1 : 0,
          ),
      );
    }
    result.ids.set(input.normalizedUrl, { id, created: !existing });
    if (withMetrics && input.metrics) {
      statements.push(metricSnapshotStatement(db, id, input.metrics, metricsAt, input.ingestMethod, input.isDemo));
      result.metricSnapshots++;
    }
  }
  // Inputs skipped as in-batch duplicates still resolve to an id.
  for (const input of inputs) {
    if (!result.ids.has(input.normalizedUrl)) {
      const twin = unique.find(
        (u) => u.normalizedUrl === input.normalizedUrl || (u.externalId && u.platform === input.platform && u.externalId === input.externalId),
      );
      const ref = twin ? result.ids.get(twin.normalizedUrl) : undefined;
      if (ref) result.ids.set(input.normalizedUrl, ref);
    }
  }

  await db.batch(statements);
  return result;
}

export function metricSnapshotStatement(
  db: D1Database,
  discoveryId: string,
  m: MetricValues,
  observedAt: string,
  origin: "api" | "manual" | "demo",
  isDemo: boolean,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO discovery_metrics (discovery_id, observed_at, views, likes, comments, shares, saves, origin, is_demo)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    )
    .bind(discoveryId, observedAt, m.views, m.likes, m.comments, m.shares, m.saves, origin, isDemo ? 1 : 0);
}

export interface DiscoveryRow {
  id: string;
  source_id: string;
  platform: string;
  external_id: string | null;
  url: string;
  normalized_url: string;
  title_original: string;
  description_original: string | null;
  author_name: string | null;
  author_id: string | null;
  country: string | null;
  country_basis: string | null;
  language: string | null;
  category: string | null;
  published_at: string | null;
  discovered_at: string;
  metrics_updated_at: string | null;
  license_info: string | null;
  confidence: string;
  evidence_notes: string | null;
  ingest_method: string;
  trend_id: string | null;
  is_demo: number;
  m_views?: number | null;
  m_likes?: number | null;
  m_comments?: number | null;
  m_shares?: number | null;
  m_saves?: number | null;
  m_observed_at?: string | null;
}

const LATEST_METRICS_JOIN = `
  LEFT JOIN discovery_metrics m ON m.id = (
    SELECT id FROM discovery_metrics WHERE discovery_id = d.id ORDER BY observed_at DESC, id DESC LIMIT 1
  )`;
const SELECT_WITH_METRICS = `SELECT d.*, m.views AS m_views, m.likes AS m_likes, m.comments AS m_comments,
  m.shares AS m_shares, m.saves AS m_saves, m.observed_at AS m_observed_at FROM discoveries d ${LATEST_METRICS_JOIN}`;

export function toDiscoveryDto(row: DiscoveryRow): DiscoveryDto {
  const hasMetrics = row.m_observed_at != null;
  return {
    id: row.id,
    sourceId: row.source_id as DiscoveryDto["sourceId"],
    platform: row.platform as DiscoveryDto["platform"],
    externalId: row.external_id,
    url: row.url,
    normalizedUrl: row.normalized_url,
    title: row.title_original,
    description: row.description_original,
    authorName: row.author_name,
    country: row.country as Country | null,
    countryBasis: row.country_basis,
    language: row.language,
    category: row.category as Category | null,
    publishedAt: row.published_at,
    discoveredAt: row.discovered_at,
    metricsUpdatedAt: row.metrics_updated_at,
    metrics: hasMetrics
      ? {
          views: row.m_views ?? null,
          likes: row.m_likes ?? null,
          comments: row.m_comments ?? null,
          shares: row.m_shares ?? null,
          saves: row.m_saves ?? null,
        }
      : null,
    licenseInfo: row.license_info,
    confidence: row.confidence as DiscoveryDto["confidence"],
    evidence: parseJson<string[]>(row.evidence_notes, []),
    ingestMethod: row.ingest_method as DiscoveryDto["ingestMethod"],
    trendId: row.trend_id,
    isDemo: row.is_demo === 1,
  };
}

export interface ListDiscoveriesOptions {
  includeDemo: boolean;
  limit?: number;
  category?: Category;
  country?: Country;
  trendId?: string;
}

export async function listDiscoveries(db: D1Database, opts: ListDiscoveriesOptions): Promise<DiscoveryDto[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (!opts.includeDemo) where.push("d.is_demo = 0");
  if (opts.category) {
    binds.push(opts.category);
    where.push(`d.category = ?${binds.length}`);
  }
  if (opts.country) {
    binds.push(opts.country);
    where.push(`d.country = ?${binds.length}`);
  }
  if (opts.trendId) {
    binds.push(opts.trendId);
    where.push(`d.trend_id = ?${binds.length}`);
  }
  binds.push(Math.min(Math.max(opts.limit ?? 50, 1), 200));
  const sql = `${SELECT_WITH_METRICS} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY d.discovered_at DESC, d.id LIMIT ?${binds.length}`;
  const { results } = await db.prepare(sql).bind(...binds).all<DiscoveryRow>();
  return results.map(toDiscoveryDto);
}

export async function getDiscovery(db: D1Database, id: string): Promise<DiscoveryDto | null> {
  const row = await db.prepare(`${SELECT_WITH_METRICS} WHERE d.id = ?1`).bind(id).first<DiscoveryRow>();
  return row ? toDiscoveryDto(row) : null;
}

export interface MetricPoint {
  observed_at: string;
  views: number | null;
}

/** Metric history (oldest first) for a set of discoveries, used by growth scoring. */
export async function viewHistory(db: D1Database, discoveryIds: string[]): Promise<Map<string, MetricPoint[]>> {
  const out = new Map<string, MetricPoint[]>();
  if (discoveryIds.length === 0) return out;
  const { results } = await db
    .prepare(
      `SELECT discovery_id, observed_at, views FROM discovery_metrics
       WHERE discovery_id IN (SELECT value FROM json_each(?1)) AND views IS NOT NULL
       ORDER BY discovery_id, observed_at`,
    )
    .bind(JSON.stringify(discoveryIds))
    .all<MetricPoint & { discovery_id: string }>();
  for (const r of results) {
    const list = out.get(r.discovery_id) ?? [];
    list.push({ observed_at: r.observed_at, views: r.views });
    out.set(r.discovery_id, list);
  }
  return out;
}
