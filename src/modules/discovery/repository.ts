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

export interface PreparedUpsert extends UpsertResult {
  /** Statements to run in ONE db.batch (atomic), optionally with extra statements. */
  statements: D1PreparedStatement[];
}

interface ExistingRow {
  id: string;
  normalized_url: string;
  platform: string;
  external_id: string | null;
  ingest_method: string;
}

const dedupKey = (platform: string, externalId: string | null) => (externalId ? `${platform}:${externalId}` : null);

/**
 * Inserts or updates discoveries with deduplication by normalized URL and by
 * (platform, external_id), and records metric snapshots. One lookup query and one
 * D1 batch (atomic), to stay within the free plan's per-invocation limits.
 */
export async function upsertDiscoveries(db: D1Database, inputs: DiscoveryInput[], now: string): Promise<UpsertResult> {
  const prepared = await prepareUpsert(db, inputs, now);
  if (prepared.statements.length) await db.batch(prepared.statements);
  return prepared;
}

/**
 * Builds the statements of an upsert without executing them, so a caller (the scan
 * step runner) can commit them together with its own progress in a single
 * transaction — an interrupted step then leaves no half-applied state.
 *
 * Provenance rules (YouTube API Services Policies III.E.4):
 *  - API data never overwrites a row a person entered manually; only a tagged
 *    metric snapshot is added (displayable, excluded from analyses, retained ≤ 30 days).
 *  - An API refresh replaces the row's API fields with the current values and
 *    updates api_refreshed_at (the 30-day clock).
 *  - A manual import of an item previously known only from the API converts it into
 *    an independent, manually observed row (API fields are replaced, policy cleared).
 */
export async function prepareUpsert(db: D1Database, inputs: DiscoveryInput[], now: string): Promise<PreparedUpsert> {
  const result: PreparedUpsert = { created: 0, updated: 0, metricSnapshots: 0, ids: new Map(), statements: [] };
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
      `SELECT id, normalized_url, platform, external_id, ingest_method FROM discoveries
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

  // 3) Build the statements.
  const statements = result.statements;
  for (const input of unique) {
    const k = dedupKey(input.platform, input.externalId);
    const existing = byUrl.get(input.normalizedUrl) ?? (k ? byExt.get(k) : undefined);
    const metricsAt = input.metricsObservedAt ?? now;
    const withMetrics = hasAnyMetric(input.metrics);
    const incomingApi = input.ingestMethod === "api";
    let id: string;
    if (existing) {
      id = existing.id;
      result.updated++;
      const existingApi = existing.ingest_method === "api";
      if (incomingApi && !existingApi) {
        // Manual/demo row: keep the human data untouched; only the snapshot below is added.
      } else if (incomingApi && existingApi) {
        statements.push(
          db
            .prepare(
              `UPDATE discoveries SET
                 title_original = ?1, description_original = ?2, author_name = ?3, author_id = ?4,
                 language = ?5, published_at = ?6, license_info = ?7,
                 country = COALESCE(country, ?8), country_basis = COALESCE(country_basis, ?9),
                 category = COALESCE(category, ?10), external_id = COALESCE(external_id, ?11),
                 analysis_allowed = ?12, data_policy = ?13, api_data_class = ?14, api_refreshed_at = ?15,
                 metrics_updated_at = CASE WHEN ?16 IS NOT NULL THEN ?16 ELSE metrics_updated_at END,
                 updated_at = ?15
               WHERE id = ?17`,
            )
            .bind(
              input.title,
              input.description,
              input.authorName,
              input.authorId,
              input.language,
              input.publishedAt,
              input.licenseInfo,
              input.country,
              input.countryBasis,
              input.category,
              input.externalId,
              input.analysisAllowed ? 1 : 0,
              input.dataPolicy,
              input.apiDataClass,
              now,
              withMetrics ? metricsAt : null,
              id,
            ),
        );
      } else if (!incomingApi && existingApi) {
        // A person observed this item: the row becomes independent manual evidence.
        statements.push(
          db
            .prepare(
              `UPDATE discoveries SET
                 source_id = ?1, url = ?2, title_original = ?3, description_original = ?4, author_name = ?5, author_id = NULL,
                 country = ?6, country_basis = ?7, language = ?8, category = ?9, published_at = ?10, license_info = ?11,
                 confidence = ?12, evidence_notes = ?13, ingest_method = ?14, analysis_allowed = ?15,
                 data_policy = NULL, api_data_class = NULL, api_refreshed_at = NULL, is_demo = ?16,
                 metrics_updated_at = ?17, updated_at = ?18
               WHERE id = ?19`,
            )
            .bind(
              input.sourceId,
              input.url,
              input.title,
              input.description,
              input.authorName,
              input.country,
              input.countryBasis,
              input.language,
              input.category,
              input.publishedAt,
              input.licenseInfo,
              input.confidence,
              JSON.stringify(input.evidence),
              input.ingestMethod,
              input.analysisAllowed ? 1 : 0,
              input.isDemo ? 1 : 0,
              withMetrics ? metricsAt : null,
              now,
              id,
            ),
        );
      } else {
        // Manual over manual: keep curated classification (COALESCE keeps existing values).
        statements.push(
          db
            .prepare(
              `UPDATE discoveries SET
                 title_original = ?1,
                 description_original = COALESCE(?2, description_original),
                 author_name = COALESCE(author_name, ?3),
                 country = COALESCE(country, ?4),
                 country_basis = COALESCE(country_basis, ?5),
                 language = COALESCE(language, ?6),
                 category = COALESCE(category, ?7),
                 published_at = COALESCE(published_at, ?8),
                 license_info = COALESCE(?9, license_info),
                 external_id = COALESCE(external_id, ?10),
                 metrics_updated_at = CASE WHEN ?11 IS NOT NULL THEN ?11 ELSE metrics_updated_at END,
                 updated_at = ?12
               WHERE id = ?13`,
            )
            .bind(
              input.title,
              input.description,
              input.authorName,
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
      }
    } else {
      id = newId();
      result.created++;
      statements.push(
        db
          .prepare(
            `INSERT INTO discoveries (
               id, source_id, platform, external_id, url, normalized_url, title_original, description_original,
               author_name, author_id, country, country_basis, language, category, published_at, discovered_at,
               metrics_updated_at, license_info, confidence, evidence_notes, ingest_method, is_demo, created_at, updated_at,
               analysis_allowed, data_policy, api_data_class, api_refreshed_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?16, ?16,
                       ?23, ?24, ?25, ?26)`,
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
            input.analysisAllowed ? 1 : 0,
            input.dataPolicy,
            input.apiDataClass,
            input.dataPolicy ? now : null,
          ),
      );
    }
    result.ids.set(input.normalizedUrl, { id, created: !existing });
    if (withMetrics && input.metrics) {
      statements.push(metricSnapshotStatement(db, id, input.metrics, metricsAt, input.ingestMethod, input.isDemo, input.dataPolicy));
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
  return result;
}

export function metricSnapshotStatement(
  db: D1Database,
  discoveryId: string,
  m: MetricValues,
  observedAt: string,
  origin: "api" | "manual" | "demo",
  isDemo: boolean,
  dataPolicy: string | null = null,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO discovery_metrics (discovery_id, observed_at, views, likes, comments, shares, saves, origin, is_demo, data_policy)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    )
    .bind(discoveryId, observedAt, m.views, m.likes, m.comments, m.shares, m.saves, origin, isDemo ? 1 : 0, dataPolicy);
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
  analysis_allowed: number;
  data_policy: string | null;
  api_refreshed_at: string | null;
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
    analysisAllowed: row.analysis_allowed === 1,
    dataPolicy: row.data_policy,
    apiRefreshedAt: row.api_refreshed_at,
  };
}

export interface ListDiscoveriesOptions {
  includeDemo: boolean;
  /** true → only independent evidence (analysis_allowed = 1). */
  independentOnly?: boolean;
  limit?: number;
  category?: Category;
  country?: Country;
  trendId?: string;
}

export async function listDiscoveries(db: D1Database, opts: ListDiscoveriesOptions): Promise<DiscoveryDto[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (!opts.includeDemo) where.push("d.is_demo = 0");
  if (opts.independentOnly) where.push("d.analysis_allowed = 1");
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

/**
 * Metric history (oldest first) for a set of discoveries, used by growth scoring.
 * Only INDEPENDENT snapshots (data_policy IS NULL, e.g. manual observations) are
 * returned: YouTube API statistics must not be used to derive metrics (III.E.4.h).
 */
export async function viewHistory(db: D1Database, discoveryIds: string[]): Promise<Map<string, MetricPoint[]>> {
  const out = new Map<string, MetricPoint[]>();
  if (discoveryIds.length === 0) return out;
  const { results } = await db
    .prepare(
      `SELECT discovery_id, observed_at, views FROM discovery_metrics
       WHERE discovery_id IN (SELECT value FROM json_each(?1)) AND views IS NOT NULL AND data_policy IS NULL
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
