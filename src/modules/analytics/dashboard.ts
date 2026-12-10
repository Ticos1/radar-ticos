import type { DashboardDto, DistributionEntry } from "../../shared/api";
import type { AppEnv } from "../../worker/env";
import { listDiscoveries } from "../discovery/repository";
import { listTrends } from "../discovery/trend-pipeline";
import { listOpportunities } from "../opportunities/generate";
import { getActiveRun, listScanRuns } from "../scheduler/scan";
import { connectorStatuses } from "../sources/registry";

/**
 * Builds the dashboard strictly from stored data. Empty database → empty lists
 * and zero counts (real zeros, i.e. "nothing found yet"), never invented numbers.
 * Demo rows are excluded unless explicitly requested, and are flagged.
 * Distributions and analysis counts use independent evidence only
 * (analysis_allowed = 1): YouTube API Data is shown as original data in the
 * discovery list, never aggregated into Radar Ticos' own metrics (III.E.4.h).
 */
export async function buildDashboard(env: AppEnv, opts: { includeDemo: boolean; now: Date }): Promise<DashboardDto> {
  const db = env.DB;
  const demoFilter = opts.includeDemo ? "" : "WHERE is_demo = 0";
  const indepFilter = opts.includeDemo ? "WHERE analysis_allowed = 1" : "WHERE is_demo = 0 AND analysis_allowed = 1";
  const [totals, byCountry, byCategory, recentDiscoveries, featuredTrends, opportunities, runs, activeScan, connectors] = await Promise.all([
    db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM discoveries ${demoFilter}) AS discoveries,
           (SELECT COUNT(*) FROM discoveries ${indepFilter}) AS independentDiscoveries,
           (SELECT COUNT(*) FROM discoveries WHERE analysis_allowed = 0 AND data_policy IS NOT NULL) AS youtubeOriginal,
           (SELECT COUNT(*) FROM trends ${demoFilter ? `${demoFilter} AND` : "WHERE"} stage <> 'individual') AS trends,
           (SELECT COUNT(*) FROM opportunities ${demoFilter}) AS opportunities,
           (SELECT COUNT(*) FROM discoveries WHERE is_demo = 1) AS demoDiscoveries`,
      )
      .first<DashboardDto["totals"]>(),
    db
      .prepare(`SELECT COALESCE(country, 'unknown') AS key, COUNT(*) AS count FROM discoveries ${indepFilter} GROUP BY key ORDER BY count DESC`)
      .all<DistributionEntry>(),
    db
      .prepare(`SELECT COALESCE(category, 'unclassified') AS key, COUNT(*) AS count FROM discoveries ${indepFilter} GROUP BY key ORDER BY count DESC`)
      .all<DistributionEntry>(),
    listDiscoveries(db, { includeDemo: opts.includeDemo, limit: 8 }),
    listTrends(db, { includeDemo: opts.includeDemo, limit: 6, minStage: "recurring_format" }),
    listOpportunities(db, { includeDemo: opts.includeDemo, limit: 6, brazilFocus: true }),
    listScanRuns(db, 1),
    getActiveRun(db),
    connectorStatuses(db, env, opts.now),
  ]);
  return {
    generatedAt: opts.now.toISOString(),
    includesDemo: opts.includeDemo,
    totals: totals ?? { discoveries: 0, independentDiscoveries: 0, youtubeOriginal: 0, trends: 0, opportunities: 0, demoDiscoveries: 0 },
    recentDiscoveries,
    featuredTrends,
    opportunities,
    byCountry: byCountry.results,
    byCategory: byCategory.results,
    lastScan: runs[0] ?? null,
    activeScan,
    connectors,
  };
}
