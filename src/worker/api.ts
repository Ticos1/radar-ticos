import type { ApiError, ManualImportResponse } from "../shared/api";
import { isCategory, isCountry } from "../shared/domain";
import { buildDashboard } from "../modules/analytics/dashboard";
import { clearDemoData, seedDemoData } from "../modules/analytics/demo";
import { HttpError, errorMessage } from "../modules/core/errors";
import { putSetting, getSetting } from "../modules/core/settings";
import { ValidationError, parseManualImport } from "../modules/discovery/manual-import";
import { getDiscovery, listDiscoveries, upsertDiscoveries } from "../modules/discovery/repository";
import { groupDiscoveries, listTrends, recomputeTrends } from "../modules/discovery/trend-pipeline";
import { createExperiment, listExperiments } from "../modules/experiments/repository";
import { getWeights, listOpportunities, scoreOpportunities, updateOpportunity } from "../modules/opportunities/generate";
import { createSavedIdea, listSavedIdeas } from "../modules/saved_ideas/repository";
import { listScanRuns, runScan } from "../modules/scheduler/scan";
import { DEFAULT_WEIGHTS, validateWeights } from "../modules/scoring/weights";
import { connectorStatuses } from "../modules/sources/registry";
import { DEFAULT_YOUTUBE_QUERIES, validateQueries } from "../modules/youtube/queries";
import type { AppEnv } from "./env";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const MAX_BODY_BYTES = 64 * 1024;

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function errorResponse(status: number, error: string, details?: unknown): Response {
  const body: ApiError = { error, ...(details !== undefined ? { details } : {}) };
  return json(body, status);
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

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i]! ^ bb[i]!;
  return diff === 0;
}

/**
 * Write endpoints require `Authorization: Bearer <ADMIN_TOKEN>`. If ADMIN_TOKEN is
 * not configured, writes are only allowed outside production (local dev/tests):
 * a deployed instance is read-only until the owner sets the secret.
 */
function requireWriteAccess(request: Request, env: AppEnv): void {
  const token = env.ADMIN_TOKEN;
  if (!token) {
    if ((env.APP_ENV ?? "production") === "production") {
      throw new HttpError(403, "Escrita desativada: configure o secret ADMIN_TOKEN (veja docs/DEPLOYMENT.md).");
    }
    return;
  }
  const header = request.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!provided || !timingSafeEqual(provided, token)) throw new HttpError(401, "Token de administrador inválido ou ausente");
}

const includeDemo = (url: URL) => url.searchParams.get("demo") === "1";

export async function handleApi(request: Request, env: AppEnv, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method.toUpperCase();
  const now = new Date();
  const db = env.DB;

  try {
    if (method === "GET" && path === "/api/health") {
      const row = await db.prepare("SELECT COUNT(*) AS n FROM sources").first<{ n: number }>();
      return json({ ok: true, app: "radar-ticos", env: env.APP_ENV ?? "production", database: row ? "ok" : "unknown", time: now.toISOString() });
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
        }),
      );
    }
    const discoveryMatch = path.match(/^\/api\/discoveries\/([\w-]{8,64})$/);
    if (method === "GET" && discoveryMatch) {
      const d = await getDiscovery(db, discoveryMatch[1]!);
      return d ? json(d) : errorResponse(404, "Descoberta não encontrada");
    }
    if (method === "POST" && path === "/api/discoveries/manual") {
      requireWriteAccess(request, env);
      const input = parseManualImport(await readJson(request), now.toISOString());
      const res = await upsertDiscoveries(db, [input], now.toISOString());
      const ref = res.ids.get(input.normalizedUrl)!;
      await db.prepare("UPDATE sources SET last_run_at = ?1, last_success_at = ?1, updated_at = ?1 WHERE id = 'manual'").bind(now.toISOString()).run();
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
      requireWriteAccess(request, env);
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
      const ok = await updateOpportunity(db, oppMatch[1]!, patch, now.toISOString());
      if (!ok) return errorResponse(404, "Oportunidade não encontrada ou nada a alterar");
      if (patch.adaptationFeasibility !== undefined) await scoreOpportunities(db, now.toISOString());
      return json({ ok: true });
    }
    if (method === "GET" && path === "/api/connectors") {
      return json(await connectorStatuses(db, env, now));
    }
    if (method === "GET" && path === "/api/scans") {
      return json(await listScanRuns(db, Number(url.searchParams.get("limit") ?? 20) || 20));
    }
    if (method === "POST" && path === "/api/scans") {
      requireWriteAccess(request, env);
      const outcome = await runScan(env, { trigger: "manual" });
      if (!outcome.started) return errorResponse(409, "Já existe uma pesquisa em execução");
      return json(outcome.run, 201);
    }
    if (method === "GET" && path === "/api/settings/scoring-weights") {
      return json({ weights: await getWeights(db), defaults: DEFAULT_WEIGHTS });
    }
    if (method === "PUT" && path === "/api/settings/scoring-weights") {
      requireWriteAccess(request, env);
      const v = validateWeights(await readJson(request));
      if (!v.ok) throw new HttpError(400, v.error);
      await putSetting(db, "scoring_weights", v.weights, now.toISOString());
      ctx.waitUntil(scoreOpportunities(db, now.toISOString()));
      return json({ weights: v.weights });
    }
    if (method === "GET" && path === "/api/settings/youtube-queries") {
      return json({ queries: await getSetting(db, "youtube_queries", DEFAULT_YOUTUBE_QUERIES), defaults: DEFAULT_YOUTUBE_QUERIES });
    }
    if (method === "PUT" && path === "/api/settings/youtube-queries") {
      requireWriteAccess(request, env);
      const v = validateQueries(await readJson(request));
      if (!v.ok) throw new HttpError(400, v.error);
      await putSetting(db, "youtube_queries", v.queries, now.toISOString());
      return json({ queries: v.queries });
    }
    if (method === "GET" && path === "/api/saved-ideas") return json(await listSavedIdeas(db));
    if (method === "POST" && path === "/api/saved-ideas") {
      requireWriteAccess(request, env);
      return json(await createSavedIdea(db, await readJson(request), now.toISOString()), 201);
    }
    if (method === "GET" && path === "/api/experiments") return json(await listExperiments(db));
    if (method === "POST" && path === "/api/experiments") {
      requireWriteAccess(request, env);
      return json(await createExperiment(db, await readJson(request), now.toISOString()), 201);
    }
    if (method === "POST" && path === "/api/demo") {
      requireWriteAccess(request, env);
      const created = await seedDemoData(db, now);
      await runAnalysisOnly(db, now);
      return json({ created, note: "Dados de demonstração criados (is_demo = 1). Visíveis apenas com ?demo=1." }, 201);
    }
    if (method === "DELETE" && path === "/api/demo") {
      requireWriteAccess(request, env);
      await clearDemoData(db);
      return json({ ok: true });
    }
    return errorResponse(404, "Rota não encontrada");
  } catch (err) {
    if (err instanceof ValidationError) return errorResponse(400, "Dados inválidos", err.issues);
    if (err instanceof HttpError) return errorResponse(err.status, err.message, err.details);
    console.error(JSON.stringify({ app: "radar-ticos", level: "error", path, msg: errorMessage(err) }));
    return errorResponse(500, "Erro interno");
  }
}

async function runAnalysisOnly(db: D1Database, now: Date): Promise<void> {
  const iso = now.toISOString();
  await groupDiscoveries(db, iso);
  await recomputeTrends(db, iso);
  await scoreOpportunities(db, iso);
}
