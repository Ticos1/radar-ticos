import type { ScanRunDto, SourceRunResult } from "../../shared/api";
import type { ScanStatus, ScanTrigger } from "../../shared/domain";
import type { AppEnv } from "../../worker/env";
import { errorMessage } from "../core/errors";
import { newId } from "../core/ids";
import { parseJson } from "../core/json";
import { ScanLogger } from "../core/logger";
import { markCoverage } from "../core/settings";
import { upsertDiscoveries } from "../discovery/repository";
import { groupDiscoveries, recomputeTrends } from "../discovery/trend-pipeline";
import { scoreOpportunities } from "../opportunities/generate";
import type { SourceConnector } from "../sources/connector";
import { buildConnectors, enabledSourceIds } from "../sources/registry";
import { acquireScanLock, releaseScanLock } from "./lock";

export interface ScanOptions {
  trigger: ScanTrigger;
  now?: () => Date;
  fetcher?: typeof fetch;
  /** Override connectors (tests). Defaults to the registry. */
  connectors?: SourceConnector[];
  /** Per-connector wall-clock timeout. */
  connectorTimeoutMs?: number;
  /** Per-connector ceiling of external requests (free plan: 50 subrequests per invocation). */
  maxRequestsPerSource?: number;
}

export type ScanOutcome = { started: false; reason: "locked" } | { started: true; run: ScanRunDto };

const STALE_RUN_MS = 30 * 60_000;

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: tempo limite de ${Math.round(ms / 1000)}s excedido`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** Marks runs left in "running" (e.g. the Worker was killed) as incomplete. */
async function markStaleRuns(db: D1Database, now: Date): Promise<number> {
  const res = await db
    .prepare(
      `UPDATE scan_runs SET status = 'incomplete', finished_at = ?1,
         error = COALESCE(error, 'Execução interrompida antes de terminar (identificada como incompleta).')
       WHERE status = 'running' AND started_at < ?2`,
    )
    .bind(now.toISOString(), new Date(now.getTime() - STALE_RUN_MS).toISOString())
    .run();
  return res.meta.changes ?? 0;
}

async function recentYouTubeIds(db: D1Database, now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const { results } = await db
    .prepare(
      `SELECT external_id FROM discoveries
       WHERE platform = 'youtube' AND external_id IS NOT NULL AND is_demo = 0 AND published_at >= ?1
       ORDER BY published_at DESC LIMIT 150`,
    )
    .bind(since)
    .all<{ external_id: string }>();
  return results.map((r) => r.external_id);
}

/**
 * The daily routine:
 *  1. run enabled connectors → 2. collect → 3. deduplicate → 4. update metrics →
 *  5. group similar content → 6. score opportunities → 7. compare international
 *  vs. Brazilian evidence → 8. record everything in scan_runs.
 * A scan where every attempted source fails is "failed"; with no runnable
 * sources it is "no_sources" — never "success".
 */
export async function runScan(env: AppEnv, opts: ScanOptions): Promise<ScanOutcome> {
  const db = env.DB;
  const clock = opts.now ?? (() => new Date());
  const startedAt = clock();
  const runId = newId();
  const logger = new ScanLogger();

  const stale = await markStaleRuns(db, startedAt);
  if (stale > 0) logger.warn(`${stale} execução(ões) anterior(es) marcada(s) como incompleta(s)`);

  if (!(await acquireScanLock(db, runId, startedAt))) {
    logger.warn("Outra pesquisa já está em execução; esta foi ignorada.");
    return { started: false, reason: "locked" };
  }

  const run: ScanRunDto = {
    id: runId,
    trigger: opts.trigger,
    status: "running",
    startedAt: startedAt.toISOString(),
    finishedAt: null,
    sourcesAttempted: 0,
    sourcesSucceeded: 0,
    sourcesFailed: 0,
    discoveriesNew: 0,
    discoveriesUpdated: 0,
    metricsSnapshots: 0,
    trendsUpdated: 0,
    opportunitiesScored: 0,
    sourceResults: [],
    log: logger.entries,
    error: null,
  };

  try {
    await db
      .prepare("INSERT INTO scan_runs (id, trigger, status, started_at) VALUES (?1, ?2, 'running', ?3)")
      .bind(runId, opts.trigger, run.startedAt)
      .run();
    logger.info(`Pesquisa iniciada (${opts.trigger})`);

    const enabled = await enabledSourceIds(db);
    const connectors = opts.connectors ?? buildConnectors({ youtubeRefreshIds: await recentYouTubeIds(db, startedAt) });
    let anyPartial = false;

    for (const connector of connectors) {
      const t0 = Date.now();
      const description = connector.describe(env);
      if (!enabled.has(connector.id) || description.state !== "ready") {
        const reason = !enabled.has(connector.id) ? "desativado" : `${description.state}: ${description.message}`;
        run.sourceResults.push({ sourceId: connector.id, status: "skipped", message: reason, discoveries: 0, durationMs: 0 });
        logger.info(`Fonte ignorada (${reason})`, connector.id);
        continue;
      }
      run.sourcesAttempted++;
      const nowIso = clock().toISOString();
      try {
        const res = await withTimeout(
          connector.collect({
            env,
            db,
            now: clock(),
            logger,
            fetcher: opts.fetcher ?? fetch.bind(globalThis),
            maxRequests: opts.maxRequestsPerSource ?? 16,
          }),
          opts.connectorTimeoutMs ?? 60_000,
          connector.id,
        );
        const up = await upsertDiscoveries(db, res.items, clock().toISOString());
        await markCoverage(db, res.coverage, nowIso);
        run.discoveriesNew += up.created;
        run.discoveriesUpdated += up.updated;
        run.metricsSnapshots += up.metricSnapshots;
        run.sourcesSucceeded++;
        const status: SourceRunResult["status"] = res.truncated ? "partial" : "success";
        if (res.truncated) anyPartial = true;
        const message = `${up.created} novas, ${up.updated} atualizadas, ${up.metricSnapshots} medições${res.warnings.length ? ` — ${res.warnings.join(" ")}` : ""}`;
        run.sourceResults.push({ sourceId: connector.id, status, message, discoveries: res.items.length, durationMs: Date.now() - t0 });
        await db
          .prepare("UPDATE sources SET last_run_at = ?1, last_success_at = ?1, last_error = ?2, updated_at = ?1 WHERE id = ?3")
          .bind(nowIso, res.warnings.length ? res.warnings.join(" ").slice(0, 1000) : null, connector.id)
          .run();
        logger.info(message, connector.id);
      } catch (err) {
        const msg = errorMessage(err).slice(0, 1000);
        run.sourcesFailed++;
        run.sourceResults.push({ sourceId: connector.id, status: "failed", message: msg, discoveries: 0, durationMs: Date.now() - t0 });
        await db
          .prepare("UPDATE sources SET last_run_at = ?1, last_error = ?2, updated_at = ?1 WHERE id = ?3")
          .bind(nowIso, msg, connector.id)
          .run();
        logger.error(`Falha: ${msg}`, connector.id);
      }
    }

    // Analysis also runs over manually imported data, even without connectors.
    let analysisError: string | null = null;
    try {
      const nowIso = clock().toISOString();
      const grouped = await groupDiscoveries(db, nowIso);
      logger.info(`Agrupamento: ${grouped.assigned} conteúdos atribuídos, ${grouped.created} novos grupos`);
      run.trendsUpdated = await recomputeTrends(db, nowIso);
      run.opportunitiesScored = await scoreOpportunities(db, nowIso);
      logger.info(`${run.trendsUpdated} grupos recalculados, ${run.opportunitiesScored} oportunidades pontuadas`);
    } catch (err) {
      analysisError = errorMessage(err);
      logger.error(`Falha na análise: ${analysisError}`);
    }

    let status: ScanStatus;
    if (run.sourcesAttempted === 0) status = "no_sources";
    else if (run.sourcesSucceeded === 0) status = "failed";
    else if (run.sourcesFailed > 0 || anyPartial || analysisError) status = "partial";
    else status = "success";
    run.status = status;
    run.error =
      status === "no_sources"
        ? "Nenhuma fonte automática pronta (verifique credenciais). A análise dos dados existentes foi executada."
        : status === "failed"
          ? "Todas as fontes tentadas falharam."
          : analysisError;
  } catch (err) {
    run.status = "failed";
    run.error = errorMessage(err);
    logger.error(`Erro inesperado: ${run.error}`);
  } finally {
    run.finishedAt = clock().toISOString();
    logger.info(`Pesquisa finalizada com status ${run.status}`);
    try {
      await db
        .prepare(
          `UPDATE scan_runs SET status = ?1, finished_at = ?2, sources_attempted = ?3, sources_succeeded = ?4, sources_failed = ?5,
             discoveries_new = ?6, discoveries_updated = ?7, metrics_snapshots = ?8, trends_updated = ?9, opportunities_scored = ?10,
             source_results = ?11, log = ?12, error = ?13 WHERE id = ?14`,
        )
        .bind(
          run.status,
          run.finishedAt,
          run.sourcesAttempted,
          run.sourcesSucceeded,
          run.sourcesFailed,
          run.discoveriesNew,
          run.discoveriesUpdated,
          run.metricsSnapshots,
          run.trendsUpdated,
          run.opportunitiesScored,
          JSON.stringify(run.sourceResults),
          JSON.stringify(logger.entries),
          run.error,
          runId,
        )
        .run();
    } finally {
      await releaseScanLock(db, runId, clock());
    }
  }
  return { started: true, run };
}

interface ScanRunRow {
  id: string;
  trigger: ScanTrigger;
  status: ScanStatus;
  started_at: string;
  finished_at: string | null;
  sources_attempted: number;
  sources_succeeded: number;
  sources_failed: number;
  discoveries_new: number;
  discoveries_updated: number;
  metrics_snapshots: number;
  trends_updated: number;
  opportunities_scored: number;
  source_results: string | null;
  log: string | null;
  error: string | null;
}

export function toScanRunDto(r: ScanRunRow): ScanRunDto {
  return {
    id: r.id,
    trigger: r.trigger,
    status: r.status,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    sourcesAttempted: r.sources_attempted,
    sourcesSucceeded: r.sources_succeeded,
    sourcesFailed: r.sources_failed,
    discoveriesNew: r.discoveries_new,
    discoveriesUpdated: r.discoveries_updated,
    metricsSnapshots: r.metrics_snapshots,
    trendsUpdated: r.trends_updated,
    opportunitiesScored: r.opportunities_scored,
    sourceResults: parseJson(r.source_results, []),
    log: parseJson(r.log, []),
    error: r.error,
  };
}

export async function listScanRuns(db: D1Database, limit = 20): Promise<ScanRunDto[]> {
  const { results } = await db.prepare("SELECT * FROM scan_runs ORDER BY started_at DESC LIMIT ?1").bind(Math.min(limit, 100)).all<ScanRunRow>();
  return results.map(toScanRunDto);
}
