import type { ApiError, EnqueueScanResponse, ManualImportResponse } from "../shared/api";
import { isCategory, isCountry } from "../shared/domain";
import { SECURITY_HEADERS } from "../shared/security-headers";
import { buildDashboard } from "../modules/analytics/dashboard";
import { clearDemoData, seedDemoData } from "../modules/analytics/demo";
import { HttpError, errorMessage } from "../modules/core/errors";
import { getSetting, putSetting } from "../modules/core/settings";
import { ValidationError, parseManualImport } from "../modules/discovery/manual-import";
import { getDiscovery, listDiscoveries, upsertDiscoveries } from "../modules/discovery/repository";
import { listTrends, runFullAnalysis } from "../modules/discovery/trend-pipeline";
import { createExperiment, listExperiments } from "../modules/experiments/repository";
import { getWeights, listOpportunities, scoreOpportunities, updateOpportunity } from "../modules/opportunities/generate";
import { createSavedIdea, listSavedIdeas } from "../modules/saved_ideas/repository";
import { enqueueScan, getScanRun, listScanRuns, runScanStep } from "../modules/scheduler/scan";
import { DEFAULT_WEIGHTS, validateWeights } from "../modules/scoring/weights";
import { connectorStatuses } from "../modules/sources/registry";
import { DEFAULT_YOUTUBE_QUERIES, validateQueries } from "../modules/youtube/queries";
import { AuthError, authConfig, authenticate } from "./auth";
import type { AppEnv } from "./env";
import { RATE_RULES, bindingAllows, clientKey, hit, peek, type RateRule } from "./rate-limit";

const JSON_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  ...SECURITY_HEADERS,
};
const MAX_BODY_BYTES = 64 * 1024;

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extra } });
}

function errorResponse(status: number, error: string, details?: unknown, extra: Record<string, string> = {}, auth?: ApiError["auth"]): Response {
  const body: ApiError = { error, ...(details !== undefined ? { details } : {}), ...(auth ? { auth } : {}) };
  return json(body, status, extra);
}

class RateLimitedError extends HttpError {
  constructor(readonly retryAfterSec: number) {
    super(429, "Muitas requisições. Aguarde antes de tentar de novo.");
  }
}

async function readJson(request: Request): Promise<unknown> {
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > MAX_BODY_BYTES) throw new HttpError(413, "Corpo da requisição muito grande");
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "Corpo da requisição muito grande");
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, "JSON inválido");
  }
}

/** Which rate rule applies to a (method, path) of a private route. */
export function ruleFor(method: string, path: string): RateRule {
  if (method === "GET") return RATE_RULES.read;
  if (method === "POST" && path === "/api/scans") return RATE_RULES.scanEnqueue;
  if (method === "POST" && path === "/api/scans/advance") return RATE_RULES.scanAdvance;
  if (method === "POST" && path === "/api/discoveries/manual") return RATE_RULES.manualImport;
  return RATE_RULES.write;
}

const includeDemo = (url: URL) => url.searchParams.get("demo") === "1";

export interface ApiOptions {
  /** Fetch used for Cloudflare Access JWKS (tests). */
  accessFetcher?: typeof fetch;
}

/**
 * Every route except GET /api/health requires authentication — reads included:
 * saved ideas, experiments, scan logs and the collected data are private.
 * Order: IP blocked by auth failures? → optional binding limiter → authenticate
 * (failures with a credential are counted) → per-route rate limit → handler.
 */
export async function handleApi(request: Request, env: AppEnv, ctx: ExecutionContext, opts: ApiOptions = {}): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method.toUpperCase();
  const now = new Date();
  const db = env.DB;
  const ip = clientKey(request);

  try {
    if (method === "GET" && path === "/api/health") {
      // Public liveness probe: no configuration, environment or data details.
      const row = await db.prepare("SELECT 1 AS ok").first<{ ok: number }>();
      return json({ ok: row?.ok === 1, app: "radar-ticos", database: row?.ok === 1 ? "ok" : "unknown" });
    }

    const blocked = await peek(db, RATE_RULES.authFailure, ip, now);
    if (!blocked.allowed) throw new RateLimitedError(blocked.retryAfterSec);
    if (!(await bindingAllows(env, ip))) throw new RateLimitedError(60);

    const auth = await authenticate(request, env, { fetcher: opts.accessFetcher });
    if (!auth.ok) {
      if (auth.credentialPresented) await hit(db, RATE_RULES.authFailure, ip, now);
      throw new AuthError(auth, authConfig(env));
    }

    const rate = await hit(db, ruleFor(method, path), ip, now);
    if (!rate.allowed) throw new RateLimitedError(rate.retryAfterSec);

    return await route(request, env, ctx, { url, path, method, now, db, authMethod: auth.method });
  } catch (err) {
    if (err instanceof ValidationError) return errorResponse(400, "Dados inválidos", err.issues);
    if (err instanceof RateLimitedError) return errorResponse(429, err.message, undefined, { "retry-after": String(err.retryAfterSec) });
    if (err instanceof AuthError) {
      const extra: Record<string, string> = err.status === 401 ? { "www-authenticate": 'Bearer realm="radar-ticos"' } : {};
      return errorResponse(err.status, err.message, undefined, extra, err.config);
    }
    if (err instanceof HttpError) return errorResponse(err.status, err.message, err.details);
    console.error(JSON.stringify({ app: "radar-ticos", level: "error", path, msg: errorMessage(err) }));
    return errorResponse(500, "Erro interno");
  }
}

interface RouteCtx {
  url: URL;
  path: string;
  method: string;
  now: Date;
  db: D1Database;
  authMethod: string;
}

async function route(request: Request, env: AppEnv, ctx: ExecutionContext, r: RouteCtx): Promise<Response> {
  const { url, path, method, now, db } = r;
  const iso = now.toISOString();

  if (method === "GET" && path === "/api/session") {
    return json({ ok: true, method: r.authMethod, env: env.APP_ENV ?? "production" });
  }
  if (method === "GET" && path === "/api/dashboard") {
    return json(await buildDashboard(env, { includeDemo: includeDemo(url), now }));
  }
  if (method === "GET" && path === "/api/discoveries") {
    const category = url.searchParams.get("category");
    const country = url.searchParams.get("country");
    return json(
      await listDiscoveries(db, {
        includeDemo: includeDemo(url),
        limit: Number(url.searchParams.get("limit") ?? 50) || 50,
        category: isCategory(category) ? category : undefined,
        country: isCountry(country) ? country : undefined,
        trendId: url.searchParams.get("trend") ?? undefined,
        independentOnly: url.searchParams.get("independent") === "1",
      }),
    );
  }
  const discoveryMatch = path.match(/^\/api\/discoveries\/([\w-]{8,64})$/);
  if (method === "GET" && discoveryMatch) {
    const d = await getDiscovery(db, discoveryMatch[1]!);
    return d ? json(d) : errorResponse(404, "Descoberta não encontrada");
  }
  if (method === "POST" && path === "/api/discoveries/manual") {
    const input = parseManualImport(await readJson(request), iso);
    const res = await upsertDiscoveries(db, [input], iso);
    const ref = res.ids.get(input.normalizedUrl)!;
    await db.prepare("UPDATE sources SET last_run_at = ?1, last_success_at = ?1, updated_at = ?1 WHERE id = 'manual'").bind(iso).run();
    const discovery = (await getDiscovery(db, ref.id))!;
    const body: ManualImportResponse = { discovery, created: ref.created, metricSnapshotRecorded: res.metricSnapshots > 0 };
    return json(body, ref.created ? 201 : 200);
  }
  if (method === "GET" && path === "/api/trends") {
    return json(await listTrends(db, { includeDemo: includeDemo(url), limit: Number(url.searchParams.get("limit") ?? 50) || 50 }));
  }
  if (method === "GET" && path === "/api/opportunities") {
    return json(
      await listOpportunities(db, {
        includeDemo: includeDemo(url),
        limit: Number(url.searchParams.get("limit") ?? 50) || 50,
        brazilFocus: url.searchParams.get("brazil") === "1",
      }),
    );
  }
  const oppMatch = path.match(/^\/api\/opportunities\/([\w-]{8,64})$/);
  if (method === "PATCH" && oppMatch) {
    const b = (await readJson(request)) as Record<string, unknown>;
    const patch: Parameters<typeof updateOpportunity>[2] = {};
    if (b.status !== undefined) {
      if (!["new", "reviewing", "saved", "discarded"].includes(b.status as string)) throw new HttpError(400, "status inválido");
      patch.status = b.status as never;
    }
    if (b.adaptationFeasibility !== undefined) {
      const v = b.adaptationFeasibility;
      if (v !== null && (typeof v !== "number" || v < 0 || v > 1)) throw new HttpError(400, "adaptationFeasibility deve estar entre 0 e 1 (ou null)");
      patch.adaptationFeasibility = v as number | null;
    }
    const ok = await updateOpportunity(db, oppMatch[1]!, patch, iso);
    if (!ok) return errorResponse(404, "Oportunidade não encontrada ou nada a alterar");
    if (patch.adaptationFeasibility !== undefined) {
      const row = await db.prepare("SELECT trend_id FROM opportunities WHERE id = ?1").bind(oppMatch[1]!).first<{ trend_id: string | null }>();
      if (row?.trend_id) await scoreOpportunities(db, iso, { trendIds: [row.trend_id] });
    }
    return json({ ok: true });
  }
  if (method === "GET" && path === "/api/connectors") {
    return json(await connectorStatuses(db, env, now));
  }
  if (method === "GET" && path === "/api/scans") {
    return json(await listScanRuns(db, Number(url.searchParams.get("limit") ?? 20) || 20));
  }
  const scanMatch = path.match(/^\/api\/scans\/([\w-]{8,64})$/);
  if (method === "GET" && scanMatch && scanMatch[1] !== "advance") {
    const run = await getScanRun(db, scanMatch[1]!);
    return run ? json(run) : errorResponse(404, "Pesquisa não encontrada");
  }
  if (method === "POST" && path === "/api/scans") {
    const { run, created } = await enqueueScan(db, "manual", now);
    if (!created) return errorResponse(409, "Já existe uma pesquisa em andamento.", { runId: run.id, phase: run.phase });
    // Best effort: start the first step now. Progress does NOT depend on this —
    // the cron tick and /api/scans/advance continue the run from D1 state.
    ctx.waitUntil(runScanStep(env).catch((e) => console.error(JSON.stringify({ app: "radar-ticos", event: "kick_step_failed", msg: errorMessage(e) }))));
    const body: EnqueueScanResponse = { run, created };
    return json(body, 202);
  }
  if (method === "POST" && path === "/api/scans/advance") {
    const out = await runScanStep(env);
    if (out.kind === "idle") return json({ kind: "idle", run: null });
    return json({ kind: out.kind, run: out.run, ...(out.kind === "error" ? { error: out.error } : {}) });
  }
  if (method === "GET" && path === "/api/settings/scoring-weights") {
    return json({ weights: await getWeights(db), defaults: DEFAULT_WEIGHTS });
  }
  if (method === "PUT" && path === "/api/settings/scoring-weights") {
    const v = validateWeights(await readJson(request));
    if (!v.ok) throw new HttpError(400, v.error);
    await putSetting(db, "scoring_weights", v.weights, iso);
    // Re-scoring happens in the next scan (score phase), in small steps.
    return json({ weights: v.weights, note: "Os novos pesos serão aplicados na próxima pesquisa." });
  }
  if (method === "GET" && path === "/api/settings/youtube-queries") {
    return json({ queries: await getSetting(db, "youtube_queries", DEFAULT_YOUTUBE_QUERIES), defaults: DEFAULT_YOUTUBE_QUERIES });
  }
  if (method === "PUT" && path === "/api/settings/youtube-queries") {
    const v = validateQueries(await readJson(request));
    if (!v.ok) throw new HttpError(400, v.error);
    await putSetting(db, "youtube_queries", v.queries, iso);
    return json({ queries: v.queries });
  }
  if (method === "GET" && path === "/api/saved-ideas") return json(await listSavedIdeas(db));
  if (method === "POST" && path === "/api/saved-ideas") {
    return json(await createSavedIdea(db, await readJson(request), iso), 201);
  }
  if (method === "GET" && path === "/api/experiments") return json(await listExperiments(db));
  if (method === "POST" && path === "/api/experiments") {
    return json(await createExperiment(db, await readJson(request), iso), 201);
  }
  if (method === "POST" && path === "/api/demo") {
    const created = await seedDemoData(db, now);
    await runFullAnalysis(db, iso, scoreOpportunities);
    return json({ created, note: "Dados de demonstração criados (is_demo = 1). Visíveis apenas com ?demo=1." }, 201);
  }
  if (method === "DELETE" && path === "/api/demo") {
    await clearDemoData(db);
    return json({ ok: true });
  }
  return errorResponse(404, "Rota não encontrada");
}
