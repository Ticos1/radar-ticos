import type { TrendDto } from "../../shared/api";
import type { BrazilStatus, Category, Confidence, Country, TrendStage } from "../../shared/domain";
import { INTERNATIONAL_COUNTRIES } from "../../shared/domain";
import { classifyBrazilGap } from "../brazil_gap/classify";
import { newId } from "../core/ids";
import { parseJson } from "../core/json";
import { getSetting } from "../core/settings";
import { DAY_MS } from "../core/time";
import { assignToClusters, signatureOf, tokenize, type ClusterProfile } from "./similarity";
import { classifyTrendStage, DEFAULT_STAGE_THRESHOLDS } from "./stage";

/** Items grouped per scan step (kept small for the 10 ms CPU limit of the free plan). */
export const GROUP_BATCH = 50;
/** Trends recomputed per scan step. */
export const TRENDS_BATCH = 100;
const MAX_PROFILE_TOKENS = 60;

interface UnassignedRow {
  id: string;
  title_original: string;
  description_original: string | null;
  category: string | null;
  country: string | null;
  is_demo: number;
}

interface TrendProfileRow {
  id: string;
  category: string | null;
  keywords: string | null;
  is_demo: number;
}

function marketOf(country: string | null): "international" | "brazil" | "unknown" {
  if (country === "BR") return "brazil";
  if (country && (INTERNATIONAL_COUNTRIES as readonly string[]).includes(country)) return "international";
  return "unknown";
}

/**
 * Step 5 of the daily routine: groups new (unassigned) discoveries with similar
 * existing content, creating trend candidates, then recomputes every trend's
 * stage and Brazil comparison from the stored evidence.
 * Demo and real data are never mixed in the same group.
 */
export async function groupDiscoveries(
  db: D1Database,
  now: string,
  limit = GROUP_BATCH,
): Promise<{ assigned: number; created: number; more: boolean }> {
  // Only independent evidence (analysis_allowed = 1) is grouped. YouTube API Data
  // is never used to build Radar Ticos' derived analyses (III.E.4.h).
  const { results: pending } = await db
    .prepare(
      `SELECT id, title_original, description_original, category, country, is_demo FROM discoveries
       WHERE trend_id IS NULL AND analysis_allowed = 1 ORDER BY discovered_at, id LIMIT ?1`,
    )
    .bind(limit)
    .all<UnassignedRow>();
  if (pending.length === 0) return { assigned: 0, created: 0, more: false };

  const { results: trendRows } = await db.prepare("SELECT id, category, keywords, is_demo FROM trends").all<TrendProfileRow>();
  const statements: D1PreparedStatement[] = [];
  let created = 0;

  for (const demo of [0, 1]) {
    const items = pending.filter((p) => p.is_demo === demo);
    if (items.length === 0) continue;
    const profiles: ClusterProfile[] = trendRows
      .filter((t) => t.is_demo === demo)
      .map((t) => ({ key: t.id, category: t.category, tokens: new Set(parseJson<string[]>(t.keywords, [])) }));
    const { assignments, newClusters } = assignToClusters(
      items.map((i) => ({ id: i.id, text: `${i.title_original} ${i.description_original?.slice(0, 300) ?? ""}`, category: i.category })),
      profiles,
    );
    const keyToId = new Map<string, string>();
    for (const c of newClusters) {
      const id = newId();
      keyToId.set(c.key, id);
      const first = items.find((i) => assignments.find((a) => a.clusterKey === c.key)?.itemId === i.id);
      const tokens = [...c.tokens].slice(0, MAX_PROFILE_TOKENS);
      statements.push(
        db
          .prepare(
            `INSERT INTO trends (id, label, category, stage, signature, keywords, is_demo, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'individual', ?4, ?5, ?6, ?7, ?7)`,
          )
          .bind(id, (first?.title_original ?? "Formato sem título").slice(0, 120), c.category, `${signatureOf(tokens)}#${id.slice(0, 8)}`, JSON.stringify(tokens), demo, now),
      );
      created++;
    }
    for (const a of assignments) {
      const trendId = keyToId.get(a.clusterKey) ?? a.clusterKey;
      const item = items.find((i) => i.id === a.itemId)!;
      statements.push(db.prepare("UPDATE discoveries SET trend_id = ?1, updated_at = ?2 WHERE id = ?3").bind(trendId, now, a.itemId));
      statements.push(
        db
          .prepare(
            `INSERT INTO trend_evidence (trend_id, discovery_id, market, similarity, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(trend_id, discovery_id) DO NOTHING`,
          )
          .bind(trendId, a.itemId, marketOf(item.country), a.similarity, now),
      );
    }
    // Grow the keyword profile of existing trends that received new items.
    const grownIds = new Set(assignments.filter((a) => !a.isNewCluster).map((a) => a.clusterKey));
    for (const id of grownIds) {
      const base = new Set(parseJson<string[]>(trendRows.find((t) => t.id === id)?.keywords ?? null, []));
      for (const a of assignments) {
        if (a.clusterKey !== id) continue;
        const m = items.find((i) => i.id === a.itemId)!;
        for (const tok of tokenize(`${m.title_original} ${m.description_original?.slice(0, 300) ?? ""}`)) base.add(tok);
      }
      statements.push(
        db.prepare("UPDATE trends SET keywords = ?1, updated_at = ?2 WHERE id = ?3").bind(JSON.stringify([...base].slice(0, MAX_PROFILE_TOKENS)), now, id),
      );
    }
  }
  if (statements.length) await db.batch(statements);
  return { assigned: pending.length, created, more: pending.length === limit };
}

interface TrendAggRow {
  id: string;
  category: string | null;
  cnt: number;
  creators: number;
  countries: string | null;
  first_pub: string | null;
  last_pub: string | null;
  recent: number;
  intl: number;
  br: number;
  br_recent: number;
  first_seen: string | null;
  last_seen: string | null;
}

/**
 * Recomputes stage, counts and Brazil status of trends from stored independent
 * evidence, one keyset page (by trend id) at a time. A trend left without
 * independent evidence is reset to "individual" with zero counts (not deleted:
 * its opportunity may carry the owner's workflow status).
 */
export async function recomputeTrends(
  db: D1Database,
  now: string,
  page: { afterId?: string | null; limit?: number } = {},
): Promise<{ processed: number; lastId: string | null; more: boolean }> {
  const limit = page.limit ?? TRENDS_BATCH;
  const recentSince = new Date(Date.parse(now) - DEFAULT_STAGE_THRESHOLDS.recentWindowDays * DAY_MS).toISOString();
  const { results } = await db
    .prepare(
      `SELECT t.id, t.category,
              COUNT(d.id) AS cnt,
              COUNT(DISTINCT COALESCE(d.author_id, d.author_name)) AS creators,
              json_group_array(DISTINCT d.country) AS countries,
              MIN(d.published_at) AS first_pub, MAX(d.published_at) AS last_pub,
              SUM(CASE WHEN d.published_at >= ?1 THEN 1 ELSE 0 END) AS recent,
              SUM(CASE WHEN d.country IN ('US','GB','JP','KR') THEN 1 ELSE 0 END) AS intl,
              SUM(CASE WHEN d.country = 'BR' THEN 1 ELSE 0 END) AS br,
              SUM(CASE WHEN d.country = 'BR' AND d.published_at >= ?1 THEN 1 ELSE 0 END) AS br_recent,
              MIN(d.discovered_at) AS first_seen, MAX(d.discovered_at) AS last_seen
       FROM trends t LEFT JOIN discoveries d ON d.trend_id = t.id AND d.analysis_allowed = 1
       WHERE t.id > ?2
       GROUP BY t.id ORDER BY t.id LIMIT ?3`,
    )
    .bind(recentSince, page.afterId ?? "", limit)
    .all<TrendAggRow>();
  const coverage = await getSetting<Record<string, string>>(db, "coverage", {});
  const statements: D1PreparedStatement[] = [];
  for (const r of results) {
    const countries = parseJson<(string | null)[]>(r.countries, []).filter((c): c is string => !!c);
    const stage = classifyTrendStage({
      discoveryCount: r.cnt,
      distinctCreators: r.creators,
      distinctCountries: countries.length,
      firstPublishedAt: r.first_pub,
      lastPublishedAt: r.last_pub,
      recentCount: r.recent,
    });
    const gap = classifyBrazilGap({
      internationalCount: r.intl,
      brazilCount: r.br,
      brazilRecentCount: r.br_recent,
      brazilCoverageChecked: r.category ? !!coverage[`BR:${r.category}`] : false,
    });
    statements.push(
      db
        .prepare(
          `UPDATE trends SET stage = ?1, stage_reason = ?2, confidence = ?3, countries = ?4, discovery_count = ?5,
             distinct_creators = ?6, international_count = ?7, brazil_count = ?8, brazil_status = ?9,
             first_seen_at = ?10, last_seen_at = ?11, updated_at = ?12 WHERE id = ?13`,
        )
        .bind(
          stage.stage,
          `${stage.reason} Brasil: ${gap.reason}`,
          stage.confidence,
          JSON.stringify(countries.sort()),
          r.cnt,
          r.creators,
          r.intl,
          r.br,
          gap.status,
          r.first_seen,
          r.last_seen,
          now,
          r.id,
        ),
    );
  }
  if (statements.length) await db.batch(statements);
  return { processed: results.length, lastId: results.at(-1)?.id ?? page.afterId ?? null, more: results.length === limit };
}

/** Runs the whole analysis (group → trends → score) synchronously, page by page. Used by small admin actions and tests. */
export async function runFullAnalysis(
  db: D1Database,
  now: string,
  score: (db: D1Database, now: string, page: { afterId?: string | null }) => Promise<{ lastId: string | null; more: boolean }>,
): Promise<void> {
  for (let i = 0; i < 1000; i++) if (!(await groupDiscoveries(db, now)).more) break;
  let after: string | null = null;
  for (let i = 0; i < 1000; i++) {
    const r = await recomputeTrends(db, now, { afterId: after });
    after = r.lastId;
    if (!r.more) break;
  }
  after = null;
  for (let i = 0; i < 1000; i++) {
    const r = await score(db, now, { afterId: after });
    after = r.lastId;
    if (!r.more) break;
  }
}

export interface TrendRow {
  id: string;
  label: string;
  category: string | null;
  stage: string;
  stage_reason: string | null;
  keywords: string | null;
  countries: string | null;
  discovery_count: number;
  distinct_creators: number;
  international_count: number;
  brazil_count: number;
  brazil_status: string;
  first_seen_at: string | null;
  last_seen_at: string | null;
  confidence: string;
  is_demo: number;
}

export function toTrendDto(r: TrendRow): TrendDto {
  return {
    id: r.id,
    label: r.label,
    category: r.category as Category | null,
    stage: r.stage as TrendStage,
    stageReason: r.stage_reason,
    keywords: parseJson<string[]>(r.keywords, []).slice(0, 12),
    countries: parseJson<Country[]>(r.countries, []),
    discoveryCount: r.discovery_count,
    distinctCreators: r.distinct_creators,
    internationalCount: r.international_count,
    brazilCount: r.brazil_count,
    brazilStatus: r.brazil_status as BrazilStatus,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    confidence: r.confidence as Confidence,
    isDemo: r.is_demo === 1,
  };
}

const STAGE_ORDER = `CASE stage WHEN 'consolidated' THEN 0 WHEN 'emerging' THEN 1 WHEN 'recurring_format' THEN 2 ELSE 3 END`;

export async function listTrends(db: D1Database, opts: { includeDemo: boolean; limit?: number; minStage?: "recurring_format" }): Promise<TrendDto[]> {
  const where: string[] = [];
  if (!opts.includeDemo) where.push("is_demo = 0");
  if (opts.minStage) where.push("stage <> 'individual'");
  const { results } = await db
    .prepare(
      `SELECT * FROM trends ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY ${STAGE_ORDER}, distinct_creators DESC, last_seen_at DESC LIMIT ?1`,
    )
    .bind(Math.min(opts.limit ?? 20, 200))
    .all<TrendRow>();
  return results.map(toTrendDto);
}
