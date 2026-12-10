/**
 * Concurrency control for scans, entirely in D1 (no paid primitives):
 *
 *  - Single active run: scan_runs.active_slot is 1 while a run is queued/running
 *    and NULL otherwise; a UNIQUE index on it makes a second active run
 *    impossible, so enqueueing is atomic (INSERT … ON CONFLICT DO NOTHING).
 *  - Step lease: only one invocation executes a step of the active run at a time.
 *    Acquiring the lease is one conditional UPDATE (atomic). A lease left by a
 *    killed invocation (e.g. CPU limit exceeded — error 1102) simply expires and
 *    the step is retried; step_attempts counts retries so a step that always
 *    dies is skipped instead of blocking the run forever.
 */
export const STEP_LEASE_MS = 2 * 60_000;
export const MAX_STEP_ATTEMPTS = 3;
/** A run with no committed step for this long is abandoned (marked incomplete). */
export const STALE_RUN_MS = 2 * 60 * 60_000;

export interface LeasedRun {
  id: string;
  step_attempts: number;
}

export async function acquireStepLease(db: D1Database, runId: string, owner: string, now: Date): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE scan_runs SET lease_owner = ?1, lease_until = ?2, step_attempts = step_attempts + 1, status = 'running'
       WHERE id = ?3 AND active_slot = 1 AND (lease_until IS NULL OR lease_until < ?4)`,
    )
    .bind(owner, new Date(now.getTime() + STEP_LEASE_MS).toISOString(), runId, now.toISOString())
    .run();
  return (res.meta.changes ?? 0) > 0;
}

/** Releases the lease without advancing (the step failed; it will be retried). */
export async function releaseStepLease(db: D1Database, runId: string, owner: string): Promise<void> {
  await db.prepare("UPDATE scan_runs SET lease_owner = NULL, lease_until = NULL WHERE id = ?1 AND lease_owner = ?2").bind(runId, owner).run();
}

/** Abandons active runs that stopped making progress, freeing the active slot. */
export async function markStaleRuns(db: D1Database, now: Date): Promise<number> {
  const res = await db
    .prepare(
      `UPDATE scan_runs SET status = 'incomplete', phase = 'done', active_slot = NULL, lease_owner = NULL, lease_until = NULL,
         finished_at = ?1,
         error = COALESCE(error, 'Execução interrompida: nenhuma etapa concluída por mais de 2 horas (marcada como incompleta).')
       WHERE active_slot = 1 AND COALESCE(heartbeat_at, started_at) < ?2`,
    )
    .bind(now.toISOString(), new Date(now.getTime() - STALE_RUN_MS).toISOString())
    .run();
  return res.meta.changes ?? 0;
}
