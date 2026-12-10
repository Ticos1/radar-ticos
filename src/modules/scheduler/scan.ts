import type { ScanRunDto, SourceRunResult } from "../../shared/api";
import type { ScanPhase, ScanStatus, ScanTrigger } from "../../shared/domain";
import type { AppEnv } from "../../worker/env";
import { errorMessage } from "../core/errors";
import { newId } from "../core/ids";
import { parseJson } from "../core/json";
import { ScanLogger, type LogEntry } from "../core/logger";
import { markCoverage } from "../core/settings";
import { prepareUpsert } from "../discovery/repository";
import { groupDiscoveries, recomputeTrends } from "../discovery/trend-pipeline";
import { scoreOpportunities } from "../opportunities/generate";
import type { SourceConnector } from "../sources/connector";
import { buildConnectors, enabledSourceIds } from "../sources/registry";
import { deleteRemovedVideosStatements, purgeExpiredYouTubeData } from "../youtube/retention";
import { MAX_STEP_ATTEMPTS, acquireStepLease, markStaleRuns, releaseStepLease } from "./lock";

/**
 * Persistent, resumable scan engine (M2 / A3).
 *
 * A scan is a row in scan_runs. POST /api/scans (or the daily cron) only
 * *enqueues* it. Work happens in small steps, each in its own Worker invocation
 * (cron tick every minute, POST /api/scans/advance from the open dashboard, and
 * a best-effort ctx.waitUntil after enqueueing). Each step:
 *   1. takes the step lease (atomic conditional UPDATE);
 *   2. does ONE bounded unit of work for the current phase;
 *   3. commits the data writes and the new phase/cursor/counters in a single
 *      D1 batch (a transaction).
 * If the invocation dies mid-step (exception, timeout, CPU limit — error 1102)
 * nothing of that step is committed, the lease expires and the step is retried.
 * Data writes are idempotent (dedup by normalized_url), so a retry cannot create
 * duplicate discoveries. After MAX_STEP_ATTEMPTS the unit is skipped and recorded.
 *
 * Phases: retention → collect → group → trends → score → finalize → done.
 */

export interface StepOptions {
  now?: () => Date;
  fetcher?: typeof fetch;
  /** Override connectors (tests). Defaults to the registry. */
  connectors?: SourceConnector[];
  /** Per-step wall-clock timeout of a connector call. */
  connectorTimeoutMs?: number;
  /** Per-step ceiling of external requests (free plan: 50 subrequests per invocation). */
  maxRequestsPerStep?: number;
}

export type StepOutcome =
  | { kind: "idle" }
  | { kind: "busy"; run: ScanRunDto }
  | { kind: "stepped"; run: ScanRunDto; phase: ScanPhase; durationMs: number }
  | { kind: "error"; run: ScanRunDto; error: string };

const MAX_LOG_ENTRIES = 200;
const MAX_RETENTION_ROUNDS = 25;
const MAX_ANALYSIS_ROUNDS = 400;
export const DAILY_CRON_HOUR_UTC = 9;

interface CollectAcc {
  startedAt: number;
  steps: number;
  created: number;
  updated: number;
  snapshots: number;
  items: number;
  removed: number;
  truncated: boolean;
  warnings: string[];
}

interface CollectCursor {
  i: number;
  sub: unknown;
  acc: CollectAcc | null;
}

interface PageCursor {
  afterId: string | null;
  rounds: number;
}

interface ScanRunRow {
  id: string;
  trigger: ScanTrigger;
  status: ScanStatus;
  phase: ScanPhase;
  active_slot: number | null;
  cursor: string | null;
  lease_owner: string | null;
  lease_until: string | null;
  heartbeat_at: string | null;
  step_count: number;
  step_attempts: number;
  last_step_ms: number | null;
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
  retention_deleted: number;
  source_results: string | null;
  log: string | null;
  error: string | null;
}

/** Counter deltas and state produced by one step. */
interface StepPlan {
  statements: D1PreparedStatement[];
  phase: ScanPhase;
  cursor: unknown;
  delta: Partial<Record<CounterColumn, number>>;
  sourceResults?: SourceRunResult[];
  /** Appended to scan_runs.error (analysis problems, skipped steps). */
  note?: string;
  /** Final status when phase becomes "done". */
  finalStatus?: ScanStatus;
  finalError?: string | null;
  afterCommit?: () => Promise<void>;
}

const COUNTERS = [
  "sources_attempted",
  "sources_succeeded",
  "sources_failed",
  "discoveries_new",
  "discoveries_updated",
  "metrics_snapshots",
  "trends_updated",
  "opportunities_scored",
  "retention_deleted",
] as const;
type CounterColumn = (typeof COUNTERS)[number];

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: tempo limite de ${Math.round(ms / 1000)}s excedido`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function getRunRow(db: D1Database, id: string): Promise<ScanRunRow | null> {
  return db.prepare("SELECT * FROM scan_runs WHERE id = ?1").bind(id).first<ScanRunRow>();
}

async function getActiveRow(db: D1Database): Promise<ScanRunRow | null> {
  return db.prepare("SELECT * FROM scan_runs WHERE active_slot = 1").first<ScanRunRow>();
}

export async function getActiveRun(db: D1Database): Promise<ScanRunDto | null> {
  const row = await getActiveRow(db);
  return row ? toScanRunDto(row) : null;
}

export async function getScanRun(db: D1Database, id: string): Promise<ScanRunDto | null> {
  const row = await getRunRow(db, id);
  return row ? toScanRunDto(row) : null;
}

/**
 * Creates a queued run unless one is already active (atomic thanks to the UNIQUE
 * index on active_slot). Returns quickly: no collection happens here.
 */
export async function enqueueScan(db: D1Database, trigger: ScanTrigger, now: Date): Promise<{ run: ScanRunDto; created: boolean }> {
  await markStaleRuns(db, now);
  const id = newId();
  const iso = now.toISOString();
  const log: LogEntry[] = [{ at: iso, level: "info", msg: `Pesquisa enfileirada (${trigger})` }];
  const res = await db
    .prepare(
      `INSERT INTO scan_runs (id, trigger, status, phase, active_slot, started_at, heartbeat_at, log)
       VALUES (?1, ?2, 'queued', 'retention', 1, ?3, ?3, ?4)
       ON CONFLICT DO NOTHING`,
    )
    .bind(id, trigger, iso, JSON.stringify(log))
    .run();
  const created = (res.meta.changes ?? 0) > 0;
  const row = created ? await getRunRow(db, id) : await getActiveRow(db);
  if (!row) throw new Error("Falha ao enfileirar a pesquisa");
  return { run: toScanRunDto(row), created };
}

/** Cron helper: enqueue the daily run once per UTC day, after 09:00 UTC. */
export async function ensureDailyRun(db: D1Database, now: Date): Promise<boolean> {
  if (now.getUTCHours() < DAILY_CRON_HOUR_UTC) return false;
  const dayStart = `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
  const existing = await db
    .prepare("SELECT 1 AS x FROM scan_runs WHERE trigger = 'cron' AND started_at >= ?1 LIMIT 1")
    .bind(dayStart)
    .first<{ x: number }>();
  if (existing) return false;
  const { created } = await enqueueScan(db, "cron", now);
  return created;
}

function finalStatusOf(row: ScanRunRow, results: SourceRunResult[]): { status: ScanStatus; error: string | null } {
  const anyPartial = results.some((r) => r.status === "partial");
  if (row.sources_attempted === 0) {
    return {
      status: "no_sources",
      error: [
        "Nenhuma fonte automática pronta (verifique credenciais). A análise dos dados existentes foi executada.",
        row.error,
      ]
        .filter(Boolean)
        .join(" "),
    };
  }
  if (row.sources_succeeded === 0) return { status: "failed", error: ["Todas as fontes tentadas falharam.", row.error].filter(Boolean).join(" ") };
  if (row.sources_failed > 0 || anyPartial || row.error) return { status: "partial", error: row.error };
  return { status: "success", error: null };
}

const POISON_MSG =
  "etapa interrompida repetidamente (possível limite de CPU do plano gratuito — erro 1102 — ou tempo esgotado); unidade ignorada";

/** Plans one step of the current phase. Data writes of the analysis phases use their own batches (idempotent). */
async function planStep(
  env: AppEnv,
  row: ScanRunRow,
  opts: StepOptions,
  logger: ScanLogger,
  clock: () => Date,
  poisoned: boolean,
): Promise<StepPlan> {
  const db = env.DB;
  const now = clock();
  const nowIso = now.toISOString();

  switch (row.phase) {
    case "retention": {
      const rounds = parseJson<{ rounds: number } | null>(row.cursor, null)?.rounds ?? 0;
      if (poisoned) {
        logger.warn(`Retenção: ${POISON_MSG}`);
        return { statements: [], phase: "collect", cursor: { i: 0, sub: null, acc: null }, delta: {}, note: "Limpeza de retenção não concluída nesta execução." };
      }
      const r = await purgeExpiredYouTubeData(db, now);
      const deleted = r.metricsDeleted + r.discoveriesDeleted;
      if (deleted > 0 || r.rateLimitRowsDeleted > 0) {
        logger.info(`Retenção YouTube (30 dias): ${r.discoveriesDeleted} itens e ${r.metricsDeleted} medições excluídos; ${r.rateLimitRowsDeleted} contadores expirados`);
      }
      const again = r.more && rounds + 1 < MAX_RETENTION_ROUNDS;
      return {
        statements: [],
        phase: again ? "retention" : "collect",
        cursor: again ? { rounds: rounds + 1 } : { i: 0, sub: null, acc: null },
        delta: { retention_deleted: deleted },
      };
    }

    case "collect": {
      const cur = parseJson<CollectCursor>(row.cursor, { i: 0, sub: null, acc: null });
      const connectors = opts.connectors ?? buildConnectors();
      const enabled = await enabledSourceIds(db);
      const results: SourceRunResult[] = [];
      let i = cur.i;
      // Skip connectors that are disabled or not ready (cheap, done in the same step).
      while (i < connectors.length && cur.acc === null) {
        const c = connectors[i]!;
        const d = c.describe(env);
        if (enabled.has(c.id) && d.state === "ready") break;
        const reason = !enabled.has(c.id) ? "desativado" : `${d.state}: ${d.message}`;
        logger.info(`Fonte ignorada (${reason})`, c.id);
        results.push({ sourceId: c.id as SourceRunResult["sourceId"], status: "skipped", message: reason, discoveries: 0, durationMs: 0 });
        i++;
      }
      if (i >= connectors.length) {
        return { statements: [], phase: "group", cursor: { afterId: null, rounds: 0 }, delta: {}, ...multiResult(results) };
      }
      const connector = connectors[i]!;
      const starting = cur.acc === null;
      const acc: CollectAcc = cur.acc ?? { startedAt: now.getTime(), steps: 0, created: 0, updated: 0, snapshots: 0, items: 0, removed: 0, truncated: false, warnings: [] };
      const delta: StepPlan["delta"] = starting ? { sources_attempted: 1 } : {};

      const finishSource = (failedMsg: string | null): StepPlan => {
        const durationMs = clock().getTime() - acc.startedAt;
        let status: SourceRunResult["status"];
        let message: string;
        const stmts: D1PreparedStatement[] = [];
        if (failedMsg !== null && acc.steps === 0) {
          status = "failed";
          message = failedMsg.slice(0, 1000);
          delta.sources_failed = (delta.sources_failed ?? 0) + 1;
          stmts.push(db.prepare("UPDATE sources SET last_run_at = ?1, last_error = ?2, updated_at = ?1 WHERE id = ?3").bind(nowIso, message, connector.id));
          logger.error(`Falha: ${message}`, connector.id);
        } else {
          if (failedMsg !== null) acc.warnings.push(failedMsg);
          status = acc.truncated || failedMsg !== null ? "partial" : "success";
          message = `${acc.created} novas, ${acc.updated} atualizadas, ${acc.snapshots} medições${acc.removed ? `, ${acc.removed} removidas (vídeo indisponível)` : ""}${acc.warnings.length ? ` — ${acc.warnings.join(" ")}` : ""}`.slice(0, 1000);
          delta.sources_succeeded = (delta.sources_succeeded ?? 0) + 1;
          stmts.push(
            db
              .prepare("UPDATE sources SET last_run_at = ?1, last_success_at = ?1, last_error = ?2, updated_at = ?1 WHERE id = ?3")
              .bind(nowIso, acc.warnings.length ? acc.warnings.join(" ").slice(0, 1000) : null, connector.id),
          );
          logger.info(message, connector.id);
        }
        results.push({ sourceId: connector.id as SourceRunResult["sourceId"], status, message, discoveries: acc.items, durationMs });
        return { statements: stmts, phase: "collect", cursor: { i: i + 1, sub: null, acc: null }, delta, ...multiResult(results) };
      };

      if (poisoned) return finishSource(`Falha: ${POISON_MSG}.`);

      try {
        const res = await withTimeout(
          connector.collect({
            env,
            db,
            now,
            logger,
            fetcher: opts.fetcher ?? fetch.bind(globalThis),
            maxRequests: opts.maxRequestsPerStep ?? 16,
            cursor: cur.sub,
            runStartedAt: row.started_at,
          }),
          opts.connectorTimeoutMs ?? 45_000,
          connector.id,
        );
        const up = await prepareUpsert(db, res.items, nowIso);
        const removal = deleteRemovedVideosStatements(db, res.removeExternalIds ?? []);
        acc.steps++;
        acc.created += up.created;
        acc.updated += up.updated;
        acc.snapshots += up.metricSnapshots;
        acc.items += res.items.length;
        acc.removed += res.removeExternalIds?.length ?? 0;
        acc.truncated ||= res.truncated;
        acc.warnings.push(...res.warnings);
        acc.warnings = acc.warnings.slice(-10);
        delta.discoveries_new = up.created;
        delta.discoveries_updated = up.updated;
        delta.metrics_snapshots = up.metricSnapshots;
        const coverage = res.coverage;
        const afterCommit = coverage.length ? () => markCoverage(db, coverage, nowIso) : undefined;
        if (res.nextCursor !== null && res.nextCursor !== undefined) {
          return {
            statements: [...up.statements, ...removal],
            phase: "collect",
            cursor: { i, sub: res.nextCursor, acc },
            delta,
            afterCommit,
            ...multiResult(results),
          };
        }
        const done = finishSource(null);
        return { ...done, statements: [...up.statements, ...removal, ...done.statements], afterCommit };
      } catch (err) {
        return finishSource(errorMessage(err));
      }
    }

    case "group": {
      const cur = parseJson<PageCursor>(row.cursor, { afterId: null, rounds: 0 });
      if (poisoned) {
        logger.error(`Agrupamento: ${POISON_MSG}`);
        return { statements: [], phase: "trends", cursor: { afterId: null, rounds: 0 }, delta: {}, note: "Agrupamento interrompido." };
      }
      try {
        const g = await groupDiscoveries(db, nowIso);
        if (g.assigned > 0) logger.info(`Agrupamento: ${g.assigned} conteúdos atribuídos, ${g.created} novos grupos`);
        const again = g.more && cur.rounds + 1 < MAX_ANALYSIS_ROUNDS;
        return {
          statements: [],
          phase: again ? "group" : "trends",
          cursor: again ? { afterId: null, rounds: cur.rounds + 1 } : { afterId: null, rounds: 0 },
          delta: {},
        };
      } catch (err) {
        logger.error(`Falha no agrupamento: ${errorMessage(err)}`);
        return { statements: [], phase: "trends", cursor: { afterId: null, rounds: 0 }, delta: {}, note: `Falha na análise: ${errorMessage(err)}` };
      }
    }

    case "trends": {
      const cur = parseJson<PageCursor>(row.cursor, { afterId: null, rounds: 0 });
      if (poisoned) {
        logger.error(`Recálculo de grupos: ${POISON_MSG}`);
        return { statements: [], phase: "score", cursor: { afterId: null, rounds: 0 }, delta: {}, note: "Recálculo de grupos interrompido." };
      }
      try {
        const t = await recomputeTrends(db, nowIso, { afterId: cur.afterId });
        const again = t.more && cur.rounds + 1 < MAX_ANALYSIS_ROUNDS;
        if (!again) logger.info(`${row.trends_updated + t.processed} grupos recalculados`);
        return {
          statements: [],
          phase: again ? "trends" : "score",
          cursor: again ? { afterId: t.lastId, rounds: cur.rounds + 1 } : { afterId: null, rounds: 0 },
          delta: { trends_updated: t.processed },
        };
      } catch (err) {
        logger.error(`Falha no recálculo de grupos: ${errorMessage(err)}`);
        return { statements: [], phase: "score", cursor: { afterId: null, rounds: 0 }, delta: {}, note: `Falha na análise: ${errorMessage(err)}` };
      }
    }

    case "score": {
      const cur = parseJson<PageCursor>(row.cursor, { afterId: null, rounds: 0 });
      if (poisoned) {
        logger.error(`Pontuação: ${POISON_MSG}`);
        return { statements: [], phase: "finalize", cursor: null, delta: {}, note: "Pontuação interrompida." };
      }
      try {
        const s = await scoreOpportunities(db, nowIso, { afterId: cur.afterId });
        const again = s.more && cur.rounds + 1 < MAX_ANALYSIS_ROUNDS;
        if (!again) logger.info(`${row.opportunities_scored + s.scored} oportunidades pontuadas`);
        return {
          statements: [],
          phase: again ? "score" : "finalize",
          cursor: again ? { afterId: s.lastId, rounds: cur.rounds + 1 } : null,
          delta: { opportunities_scored: s.scored },
        };
      } catch (err) {
        logger.error(`Falha na pontuação: ${errorMessage(err)}`);
        return { statements: [], phase: "finalize", cursor: null, delta: {}, note: `Falha na análise: ${errorMessage(err)}` };
      }
    }

    case "finalize":
    default: {
      const results = parseJson<SourceRunResult[]>(row.source_results, []);
      const { status, error } = finalStatusOf(row, results);
      logger.info(`Pesquisa finalizada com status ${status}`);
      return { statements: [], phase: "done", cursor: null, delta: {}, finalStatus: status, finalError: error };
    }
  }
}

function multiResult(results: SourceRunResult[]): { sourceResults?: SourceRunResult[] } {
  return results.length ? { sourceResults: results } : {};
}

/**
 * Executes at most ONE step of the active run. Safe to call concurrently and
 * repeatedly (cron tick, dashboard polling, waitUntil): only the lease holder works.
 */
export async function runScanStep(env: AppEnv, opts: StepOptions = {}): Promise<StepOutcome> {
  const db = env.DB;
  const clock = opts.now ?? (() => new Date());
  const t0 = Date.now();
  const startNow = clock();
  await markStaleRuns(db, startNow);
  const active = await getActiveRow(db);
  if (!active) return { kind: "idle" };

  const owner = newId();
  if (!(await acquireStepLease(db, active.id, owner, startNow))) return { kind: "busy", run: toScanRunDto(active) };
  const row = (await getRunRow(db, active.id))!;
  const poisoned = row.step_attempts > MAX_STEP_ATTEMPTS;
  const logger = new ScanLogger(50);
  if (row.step_count === 0 && row.step_attempts === 1) logger.info(`Pesquisa iniciada (${row.trigger})`);

  let plan: StepPlan;
  try {
    plan = await planStep(env, row, opts, logger, clock, poisoned);
  } catch (err) {
    const msg = errorMessage(err);
    logger.error(`Erro na etapa ${row.phase} (tentativa ${row.step_attempts}/${MAX_STEP_ATTEMPTS}): ${msg}`);
    const log = mergeLog(row.log, logger.entries);
    await db.prepare("UPDATE scan_runs SET log = ?1 WHERE id = ?2 AND lease_owner = ?3").bind(JSON.stringify(log), row.id, owner).run();
    await releaseStepLease(db, row.id, owner);
    console.error(JSON.stringify({ app: "radar-ticos", event: "scan_step_error", run: row.id, phase: row.phase, attempt: row.step_attempts, msg }));
    return { kind: "error", run: (await getScanRun(db, row.id))!, error: msg };
  }

  const durationMs = Date.now() - t0;
  const endIso = clock().toISOString();
  const results = parseJson<SourceRunResult[]>(row.source_results, []);
  if (plan.sourceResults) results.push(...plan.sourceResults);
  const log = mergeLog(row.log, logger.entries);
  const error = plan.phase === "done" ? (plan.finalError ?? null) : [row.error, plan.note].filter(Boolean).join(" ") || null;

  const sets = COUNTERS.map((c, idx) => `${c} = ${c} + ?${idx + 1}`);
  const binds: unknown[] = COUNTERS.map((c) => plan.delta[c] ?? 0);
  const push = (sql: string, v: unknown) => {
    binds.push(v);
    sets.push(sql.replace("?", `?${binds.length}`));
  };
  push("phase = ?", plan.phase);
  push("cursor = ?", plan.cursor === null || plan.cursor === undefined ? null : JSON.stringify(plan.cursor));
  push("source_results = ?", JSON.stringify(results));
  push("log = ?", JSON.stringify(log));
  push("error = ?", error);
  push("heartbeat_at = ?", endIso);
  push("last_step_ms = ?", durationMs);
  sets.push("step_count = step_count + 1", "step_attempts = 0", "lease_owner = NULL", "lease_until = NULL");
  if (plan.phase === "done") {
    push("status = ?", plan.finalStatus ?? "failed");
    push("finished_at = ?", endIso);
    sets.push("active_slot = NULL");
  }
  binds.push(row.id);
  const idIdx = binds.length;
  binds.push(owner);
  const ownerIdx = binds.length;
  const runUpdate = db
    .prepare(`UPDATE scan_runs SET ${sets.join(", ")} WHERE id = ?${idIdx} AND lease_owner = ?${ownerIdx}`)
    .bind(...binds);

  // One transaction: data writes + new phase/cursor/counters.
  await db.batch([...plan.statements, runUpdate]);
  if (plan.afterCommit) await plan.afterCommit().catch((e) => console.warn(JSON.stringify({ app: "radar-ticos", event: "after_commit_failed", msg: errorMessage(e) })));

  // Wall-clock per step. CPU time is not readable from inside a Worker; it is shown
  // per invocation in Workers Logs / Observability (see docs/DEPLOYMENT.md).
  console.log(JSON.stringify({ app: "radar-ticos", event: "scan_step", run: row.id, phase: row.phase, next: plan.phase, wallMs: durationMs, attempt: row.step_attempts }));
  return { kind: "stepped", run: (await getScanRun(db, row.id))!, phase: row.phase, durationMs };
}

function mergeLog(existing: string | null, add: LogEntry[]): LogEntry[] {
  const merged = [...parseJson<LogEntry[]>(existing, []), ...add];
  return merged.length > MAX_LOG_ENTRIES ? [...merged.slice(0, 20), ...merged.slice(-(MAX_LOG_ENTRIES - 20))] : merged;
}

/** Runs steps until the active run finishes (tests, local scripts). Production never loops like this. */
export async function drainScan(env: AppEnv, opts: StepOptions = {}, maxSteps = 500): Promise<ScanRunDto | null> {
  let last: ScanRunDto | null = null;
  for (let n = 0; n < maxSteps; n++) {
    const out = await runScanStep(env, opts);
    if (out.kind === "idle") return last;
    if (out.kind === "busy") return out.run;
    last = out.run;
    if (out.run.status !== "queued" && out.run.status !== "running") return out.run;
  }
  return last;
}

export function toScanRunDto(r: ScanRunRow): ScanRunDto {
  return {
    id: r.id,
    trigger: r.trigger,
    status: r.status,
    phase: r.phase,
    stepCount: r.step_count,
    heartbeatAt: r.heartbeat_at,
    lastStepMs: r.last_step_ms,
    retentionDeleted: r.retention_deleted,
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
  const { results } = await db.prepare("SELECT * FROM scan_runs ORDER BY started_at DESC LIMIT ?1").bind(Math.min(Math.max(limit, 1), 100)).all<ScanRunRow>();
  return results.map(toScanRunDto);
}
