import type { AppEnv } from "./env";

/**
 * Rate limiting (M3), enforced in the backend.
 *
 * Primary mechanism: fixed-window counters in D1 (table rate_limits). One
 * conditional UPSERT per check — atomic, free, and strongly consistent (unlike
 * the per-location, eventually consistent Workers Rate Limiting binding).
 * Optional first line: if an `API_RATE_LIMITER` binding is configured (see
 * docs/DEPLOYMENT.md), it is consulted first per client IP. It is not enabled by
 * default because its availability on the free plan was not confirmed.
 *
 * Limits are sized for one person using the panel.
 */
export interface RateRule {
  name: string;
  limit: number;
  windowSec: number;
}

export const RATE_RULES = {
  /** Invalid credentials presented, per IP. */
  authFailure: { name: "auth-fail", limit: 10, windowSec: 15 * 60 },
  /** Creating scans (the UI blocks repeats too, but this is the real guard). */
  scanEnqueue: { name: "scan-enqueue", limit: 6, windowSec: 60 * 60 },
  /** Advancing scan steps from the open panel (one call every ~3 s). */
  scanAdvance: { name: "scan-advance", limit: 30, windowSec: 60 },
  manualImport: { name: "manual-import", limit: 60, windowSec: 10 * 60 },
  /** Any other write. */
  write: { name: "write", limit: 60, windowSec: 10 * 60 },
  /** Reads (generous; protects D1 read quota against loops). */
  read: { name: "read", limit: 600, windowSec: 10 * 60 },
} satisfies Record<string, RateRule>;

export interface RateDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export function clientKey(request: Request): string {
  return request.headers.get("cf-connecting-ip") ?? "local";
}

/** Counts one hit and decides. A hit over the limit is still recorded (blocks retries until the window ends). */
export async function hit(db: D1Database, rule: RateRule, subject: string, now: Date): Promise<RateDecision> {
  const nowS = Math.floor(now.getTime() / 1000);
  const windowStartS = nowS - (nowS % rule.windowSec);
  const windowStart = new Date(windowStartS * 1000).toISOString();
  const expiresAt = new Date((windowStartS + rule.windowSec) * 1000).toISOString();
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count, expires_at) VALUES (?1, ?2, 1, ?3)
       ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(`${rule.name}:${subject}`, windowStart, expiresAt)
    .first<{ count: number }>();
  const count = row?.count ?? 1;
  return {
    allowed: count <= rule.limit,
    remaining: Math.max(0, rule.limit - count),
    retryAfterSec: Math.max(1, windowStartS + rule.windowSec - nowS),
  };
}

/** Current count without incrementing (used to refuse requests from an IP already blocked for auth failures). */
export async function peek(db: D1Database, rule: RateRule, subject: string, now: Date): Promise<RateDecision> {
  const nowS = Math.floor(now.getTime() / 1000);
  const windowStartS = nowS - (nowS % rule.windowSec);
  const row = await db
    .prepare("SELECT count FROM rate_limits WHERE key = ?1 AND window_start = ?2")
    .bind(`${rule.name}:${subject}`, new Date(windowStartS * 1000).toISOString())
    .first<{ count: number }>();
  const count = row?.count ?? 0;
  return { allowed: count < rule.limit, remaining: Math.max(0, rule.limit - count), retryAfterSec: Math.max(1, windowStartS + rule.windowSec - nowS) };
}

/** Optional Workers Rate Limiting binding (if configured). Returns false when it says "over limit". */
export async function bindingAllows(env: AppEnv, key: string): Promise<boolean> {
  if (!env.API_RATE_LIMITER) return true;
  try {
    const { success } = await env.API_RATE_LIMITER.limit({ key });
    return success;
  } catch {
    return true; // never lock the owner out because of an optional layer
  }
}
