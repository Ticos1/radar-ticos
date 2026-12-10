import type { OpportunityDto, ScoreFactorDto, ScoringWeights } from "../../shared/api";
import type { BrazilStatus, TrendStage } from "../../shared/domain";
import { newId } from "../core/ids";
import { parseJson } from "../core/json";
import { getSetting } from "../core/settings";
import { viewHistory } from "../discovery/repository";
import { computeScore } from "../scoring/engine";
import {
  adaptationFactor,
  brazilGapFactor,
  growthFactor,
  originalityFactor,
  pokemonRelevanceFactor,
  recencyFactor,
} from "../scoring/factors";
import { DEFAULT_WEIGHTS } from "../scoring/weights";

/** Trends scored per scan step. */
export const SCORE_BATCH = 50;

interface TrendForScoring {
  id: string;
  label: string;
  stage: TrendStage;
  stage_reason: string | null;
  brazil_status: BrazilStatus;
  distinct_creators: number;
  discovery_count: number;
  is_demo: number;
  adaptation_feasibility: number | null;
}

interface ItemRow {
  id: string;
  trend_id: string;
  title_original: string;
  description_original: string | null;
  published_at: string | null;
}

export async function getWeights(db: D1Database): Promise<ScoringWeights> {
  return getSetting<ScoringWeights>(db, "scoring_weights", DEFAULT_WEIGHTS);
}

/**
 * Step 6 of the daily routine: computes an explainable 0–100 opportunity score
 * for every trend candidate. Existing workflow status (saved/discarded) and the
 * manual adaptation judgement are preserved.
 */
export async function scoreOpportunities(
  db: D1Database,
  now: string,
  page: { afterId?: string | null; limit?: number; trendIds?: string[] } = {},
): Promise<{ scored: number; lastId: string | null; more: boolean }> {
  const limit = page.limit ?? SCORE_BATCH;
  const weights = await getWeights(db);
  const only = page.trendIds ? "AND t.id IN (SELECT value FROM json_each(?3))" : "";
  const { results: trends } = await db
    .prepare(
      `SELECT t.id, t.label, t.stage, t.stage_reason, t.brazil_status, t.distinct_creators, t.discovery_count, t.is_demo,
              o.adaptation_feasibility
       FROM trends t LEFT JOIN opportunities o ON o.trend_id = t.id
       WHERE t.id > ?1 ${only} ORDER BY t.id LIMIT ?2`,
    )
    .bind(...[page.afterId ?? "", limit, ...(page.trendIds ? [JSON.stringify(page.trendIds)] : [])])
    .all<TrendForScoring>();
  if (trends.length === 0) return { scored: 0, lastId: page.afterId ?? null, more: false };
  const lastId = trends.at(-1)!.id;
  const more = trends.length === limit;
  const scorable = trends.filter((t) => t.discovery_count > 0);
  // A group left without independent evidence keeps its opportunity row (workflow
  // status) but loses its score: an old score must not survive without evidence.
  const emptied = trends.filter((t) => t.discovery_count === 0).map((t) => t.id);
  const clearEmpty = emptied.length
    ? [
        db
          .prepare(
            `UPDATE opportunities SET score = NULL, coverage = 0, score_breakdown = '[]',
               summary = 'Sem evidências independentes no grupo.', computed_at = ?1, updated_at = ?1
             WHERE trend_id IN (SELECT value FROM json_each(?2))`,
          )
          .bind(now, JSON.stringify(emptied)),
      ]
    : [];
  if (scorable.length === 0) {
    if (clearEmpty.length) await db.batch(clearEmpty);
    return { scored: 0, lastId, more };
  }

  // Only independent evidence is scored: rows with analysis_allowed = 0 (YouTube
  // API Data) never reach the factors, and viewHistory() ignores their metrics.
  const { results: items } = await db
    .prepare(
      `SELECT id, trend_id, title_original, description_original, published_at FROM discoveries
       WHERE analysis_allowed = 1 AND trend_id IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify(scorable.map((t) => t.id)))
    .all<ItemRow>();
  const byTrend = new Map<string, ItemRow[]>();
  for (const it of items) {
    const list = byTrend.get(it.trend_id) ?? [];
    list.push(it);
    byTrend.set(it.trend_id, list);
  }
  const histories = await viewHistory(db, items.map((i) => i.id));

  const statements: D1PreparedStatement[] = [];
  for (const t of scorable) {
    const members = byTrend.get(t.id) ?? [];
    const gapReason = t.stage_reason?.split("Brasil: ")[1] ?? "";
    const result = computeScore(
      {
        growth: growthFactor(members.map((m) => histories.get(m.id) ?? [])),
        recency: recencyFactor(members.map((m) => m.published_at), now),
        pokemonRelevance: pokemonRelevanceFactor(members.map((m) => ({ title: m.title_original, description: m.description_original }))),
        originality: originalityFactor(t.distinct_creators, t.discovery_count),
        brazilGap: brazilGapFactor(t.brazil_status, gapReason || "Comparação com o Brasil."),
        adaptationFeasibility: adaptationFactor(t.adaptation_feasibility),
      },
      weights,
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO opportunities (id, trend_id, discovery_id, title, score, score_breakdown, coverage, summary, brazil_status,
             computed_at, is_demo, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?10, ?10)
           ON CONFLICT(trend_id) WHERE trend_id IS NOT NULL DO UPDATE SET
             title = excluded.title, score = excluded.score, score_breakdown = excluded.score_breakdown,
             coverage = excluded.coverage, summary = excluded.summary, brazil_status = excluded.brazil_status,
             computed_at = excluded.computed_at, updated_at = excluded.updated_at`,
        )
        .bind(
          newId(),
          t.id,
          members[0]?.id ?? null,
          t.label,
          result.score,
          JSON.stringify(result.factors),
          result.coverage,
          result.summary,
          t.brazil_status,
          now,
          t.is_demo,
        ),
    );
  }
  await db.batch([...statements, ...clearEmpty]);
  return { scored: scorable.length, lastId, more };
}

interface OpportunityRow {
  id: string;
  trend_id: string | null;
  title: string;
  score: number | null;
  score_breakdown: string;
  coverage: number;
  summary: string | null;
  brazil_status: string;
  status: string;
  computed_at: string;
  is_demo: number;
  stage: string | null;
}

export function toOpportunityDto(r: OpportunityRow): OpportunityDto & { summary: string | null } {
  return {
    id: r.id,
    trendId: r.trend_id,
    title: r.title,
    score: r.score,
    coverage: r.coverage,
    factors: parseJson<ScoreFactorDto[]>(r.score_breakdown, []),
    brazilStatus: r.brazil_status as BrazilStatus,
    stage: r.stage as TrendStage | null,
    status: r.status as OpportunityDto["status"],
    computedAt: r.computed_at,
    isDemo: r.is_demo === 1,
    summary: r.summary,
  };
}

export async function listOpportunities(
  db: D1Database,
  opts: { includeDemo: boolean; limit?: number; brazilFocus?: boolean },
): Promise<OpportunityDto[]> {
  const where = ["o.status <> 'discarded'"];
  if (!opts.includeDemo) where.push("o.is_demo = 0");
  if (opts.brazilFocus) where.push("o.brazil_status IN ('underexplored', 'emerging_br')");
  const { results } = await db
    .prepare(
      `SELECT o.*, t.stage FROM opportunities o LEFT JOIN trends t ON t.id = o.trend_id
       WHERE ${where.join(" AND ")}
       ORDER BY o.score IS NULL, o.score DESC, o.computed_at DESC LIMIT ?1`,
    )
    .bind(Math.min(opts.limit ?? 20, 200))
    .all<OpportunityRow>();
  return results.map(toOpportunityDto);
}

export async function updateOpportunity(
  db: D1Database,
  id: string,
  patch: { status?: OpportunityDto["status"]; adaptationFeasibility?: number | null },
  now: string,
): Promise<boolean> {
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (patch.status) {
    binds.push(patch.status);
    sets.push(`status = ?${binds.length}`);
  }
  if (patch.adaptationFeasibility !== undefined) {
    binds.push(patch.adaptationFeasibility);
    sets.push(`adaptation_feasibility = ?${binds.length}`);
  }
  if (sets.length === 0) return false;
  binds.push(now);
  sets.push(`updated_at = ?${binds.length}`);
  binds.push(id);
  const res = await db.prepare(`UPDATE opportunities SET ${sets.join(", ")} WHERE id = ?${binds.length}`).bind(...binds).run();
  return (res.meta.changes ?? 0) > 0;
}
