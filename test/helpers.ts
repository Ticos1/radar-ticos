import { env } from "cloudflare:workers";
import type { AppEnv } from "../src/worker/env";

export const testEnv = (overrides: Partial<AppEnv> = {}): AppEnv => ({ ...(env as unknown as AppEnv), ...overrides });

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Builds a fake fetch from a routing function, recording every requested URL. */
export function fakeFetch(route: (url: URL) => Response | Promise<Response>): typeof fetch & { calls: URL[] } {
  const calls: URL[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    calls.push(url);
    return route(url);
  }) as typeof fetch & { calls: URL[] };
  fn.calls = calls;
  return fn;
}

/** Clears data tables between tests (storage is shared within a test file). Keeps the seeded sources. */
export async function resetDb(): Promise<void> {
  const db = (env as unknown as AppEnv).DB;
  await db.batch(
    ["opportunities", "trend_evidence", "discovery_metrics", "discoveries", "trends", "saved_ideas", "experiments", "scan_runs", "settings", "api_usage", "rate_limits"].map(
      (t) => db.prepare(`DELETE FROM ${t}`),
    ),
  );
  await db.prepare("UPDATE sources SET last_run_at = NULL, last_success_at = NULL, last_error = NULL").run();
}
