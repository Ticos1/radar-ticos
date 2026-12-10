import { YOUTUBE_DATA_POLICY } from "../../shared/domain";
import { getSetting } from "../core/settings";
import { errorMessage } from "../core/errors";
import { toIsoOrNull } from "../core/time";
import { metricOrNull, type DiscoveryInput } from "../discovery/types";
import type { CollectContext, CollectResult, ConnectorDescription, SourceConnector } from "../sources/connector";
import { HttpStatusError } from "../sources/http";
import { recordCalls, reserveDailyCalls } from "../sources/usage";
import type { AppEnv } from "../../worker/env";
import { QUOTA_COST, YouTubeClient, type YtVideo } from "./client";
import { DEFAULT_YOUTUBE_QUERIES, planQueries, type YouTubeQuery } from "./queries";

export const YOUTUBE_MAX_DAILY_SEARCH = 20; // hard ceiling requested for Sprint 1
/** search.list calls per scan step (each step is a separate Worker invocation). */
export const SEARCHES_PER_STEP = 2;
/** Stored videos re-fetched per refresh step (one videos.list call). */
export const REFRESH_BATCH = 50;
export const MAX_REFRESH_STEPS = 3;

export interface YouTubeLimits {
  dailySearchBudget: number;
  searchesPerRun: number;
  maxResultsPerSearch: number;
  lookbackDays: number;
}

export function youtubeLimits(env: AppEnv): YouTubeLimits {
  const parse = (v: string | undefined, d: number) => {
    const n = Number.parseInt(v ?? "", 10);
    return Number.isFinite(n) && n >= 0 ? n : d;
  };
  const dailySearchBudget = Math.min(parse(env.YOUTUBE_SEARCH_DAILY_BUDGET, 20), YOUTUBE_MAX_DAILY_SEARCH);
  return {
    dailySearchBudget,
    searchesPerRun: Math.min(parse(env.YOUTUBE_SEARCH_PER_RUN, 10), dailySearchBudget),
    maxResultsPerSearch: 25,
    lookbackDays: 14,
  };
}

/** The connector only runs when explicitly enabled (kept off until the first production CPU measurement). */
export const youtubeEnabled = (env: AppEnv) => env.YOUTUBE_ENABLED === "true";

const LICENSES: Record<string, string> = {
  creativeCommon: "Creative Commons Atribuição (CC BY), conforme declarado no YouTube",
  youtube: "Licença padrão do YouTube (direitos reservados ao criador)",
};

function isQuotaError(err: unknown): boolean {
  return err instanceof HttpStatusError && err.status === 403 && /quotaExceeded|dailyLimitExceeded|rateLimitExceeded/.test(err.body);
}

function isAuthError(err: unknown): boolean {
  return err instanceof HttpStatusError && (err.status === 400 || err.status === 403) && /keyInvalid|API key not valid|accessNotConfigured|forbidden/i.test(err.body);
}

/**
 * Maps a video to a DiscoveryInput tagged as YouTube API Data (Non-Authorized: fetched
 * with an API key, no user credentials). analysisAllowed = false: it may be
 * displayed as original data, but never feeds Radar Ticos' derived analyses
 * (Developer Policies III.E.4.h).
 */
export function videoToDiscovery(v: YtVideo, query: YouTubeQuery | null, observedAt: string): DiscoveryInput | null {
  const s = v.snippet;
  if (!s?.title || !v.id) return null;
  const language = s.defaultAudioLanguage ?? s.defaultLanguage ?? null;
  const evidence = ["Dados obtidos da YouTube Data API v3 (oficial). Exibidos como dados originais; não alimentam a pontuação do Radar Ticos."];
  if (query) {
    evidence.push(`Encontrado pela consulta “${query.q}” (regionCode=${query.regionCode}, relevanceLanguage=${query.relevanceLanguage}).`);
    evidence.push("País = mercado da busca (regionCode), não o país declarado do canal. Categoria atribuída pela consulta; revisar.");
  }
  if (!language) evidence.push("Idioma não declarado pelo canal.");
  const stats = v.statistics;
  return {
    sourceId: "youtube",
    platform: "youtube",
    externalId: v.id,
    url: `https://www.youtube.com/watch?v=${v.id}`,
    normalizedUrl: `https://www.youtube.com/watch?v=${v.id}`,
    title: s.title,
    description: s.description?.trim() ? s.description : null,
    authorName: s.channelTitle ?? null,
    authorId: s.channelId ?? null,
    country: query?.regionCode ?? null,
    countryBasis: query ? "search_region" : null,
    language,
    category: query?.category ?? null,
    publishedAt: toIsoOrNull(s.publishedAt),
    licenseInfo: v.status?.license ? (LICENSES[v.status.license] ?? v.status.license) : null,
    confidence: "medium",
    evidence,
    ingestMethod: "api",
    isDemo: false,
    analysisAllowed: false,
    dataPolicy: YOUTUBE_DATA_POLICY,
    apiDataClass: "non_authorized",
    // Hidden counters are absent from the API response → null, never 0.
    metrics: stats
      ? {
          views: metricOrNull(stats.viewCount),
          likes: metricOrNull(stats.likeCount),
          comments: metricOrNull(stats.commentCount),
          shares: null,
          saves: null,
        }
      : null,
    metricsObservedAt: observedAt,
  };
}

interface YtCursor {
  stage: "search" | "refresh";
  queryIndex: number;
  refreshSteps: number;
  searchOk: number;
  searchFailed: number;
}

function readCursor(c: unknown): YtCursor {
  const base: YtCursor = { stage: "search", queryIndex: 0, refreshSteps: 0, searchOk: 0, searchFailed: 0 };
  if (!c || typeof c !== "object") return base;
  const o = c as Partial<YtCursor>;
  return {
    stage: o.stage === "refresh" ? "refresh" : "search",
    queryIndex: Number.isInteger(o.queryIndex) ? o.queryIndex! : 0,
    refreshSteps: Number.isInteger(o.refreshSteps) ? o.refreshSteps! : 0,
    searchOk: Number.isInteger(o.searchOk) ? o.searchOk! : 0,
    searchFailed: Number.isInteger(o.searchFailed) ? o.searchFailed! : 0,
  };
}

/**
 * Stored YouTube API rows to refresh (III.E.4.e/f: keep data current). Only items
 * published in the last 30 days keep being refreshed; older ones stop being
 * refreshed and are deleted by the retention step before reaching 30 days.
 */
async function idsToRefresh(db: D1Database, now: Date): Promise<string[]> {
  const staleBefore = new Date(now.getTime() - 20 * 3_600_000).toISOString();
  const publishedSince = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const { results } = await db
    .prepare(
      `SELECT external_id FROM discoveries
       WHERE data_policy = ?1 AND ingest_method = 'api' AND external_id IS NOT NULL
         AND api_refreshed_at < ?2 AND published_at >= ?3
       ORDER BY api_refreshed_at LIMIT ?4`,
    )
    .bind(YOUTUBE_DATA_POLICY, staleBefore, publishedSince, REFRESH_BATCH)
    .all<{ external_id: string }>();
  return results.map((r) => r.external_id);
}

export function createYouTubeConnector(): SourceConnector {
  return {
    id: "youtube",
    name: "YouTube Data API v3",
    mode: "api",
    describe(env: AppEnv): ConnectorDescription {
      const limits = youtubeLimits(env);
      const setup = [
        "Criar um projeto no Google Cloud Console (gratuito, sem cartão para a cota padrão).",
        "Ativar “YouTube Data API v3” em APIs e serviços.",
        "Criar uma chave de API e restringi-la à YouTube Data API v3.",
        "Executar: npx wrangler secret put YOUTUBE_API_KEY",
        "Após a primeira medição de CPU em produção, definir YOUTUBE_ENABLED = \"true\" em wrangler.jsonc.",
      ];
      if (!env.YOUTUBE_API_KEY) {
        return {
          state: "needs_credentials",
          message: "Integração pronta, mas a chave YOUTUBE_API_KEY não está configurada. Nenhum dado do YouTube é coletado.",
          setupSteps: setup,
        };
      }
      if (!youtubeEnabled(env)) {
        return {
          state: "disabled",
          message: "Chave presente, mas o conector está desligado (YOUTUBE_ENABLED ≠ \"true\") até a primeira medição de CPU em produção.",
          setupSteps: setup.slice(4),
        };
      }
      return {
        state: "ready",
        message: `Configurado. Orçamento interno: ${limits.dailySearchBudget} search.list/dia, ${limits.searchesPerRun} por pesquisa, ${SEARCHES_PER_STEP} por etapa.`,
        setupSteps: [],
      };
    },
    async collect(ctx: CollectContext): Promise<CollectResult> {
      const apiKey = ctx.env.YOUTUBE_API_KEY;
      if (!apiKey) throw new Error("YOUTUBE_API_KEY ausente");
      if (!youtubeEnabled(ctx.env)) throw new Error("Conector do YouTube desligado (YOUTUBE_ENABLED)");
      const limits = youtubeLimits(ctx.env);
      const client = new YouTubeClient(apiKey, ctx.fetcher);
      const cur = readCursor(ctx.cursor);
      const result: CollectResult = { items: [], truncated: false, warnings: [], coverage: [], requestsMade: 0, nextCursor: null };
      const observedAt = ctx.now.toISOString();

      const fetchDetails = async (ids: string[], queryOf: (id: string) => YouTubeQuery | null): Promise<YtVideo[] | null> => {
        if (ids.length === 0) return [];
        if (result.requestsMade >= ctx.maxRequests) {
          result.truncated = true;
          result.warnings.push("Limite de requisições da etapa atingido antes de videos.list.");
          return null;
        }
        result.requestsMade++;
        try {
          const videos = await client.videos(ids);
          await recordCalls(ctx.db, "youtube", "videos.list", ctx.now, 1, QUOTA_COST["videos.list"]);
          for (const v of videos) {
            const d = videoToDiscovery(v, queryOf(v.id), observedAt);
            if (d) result.items.push(d);
          }
          return videos;
        } catch (err) {
          result.truncated = true;
          result.warnings.push(isQuotaError(err) ? "Cota do YouTube excedida durante videos.list." : `Falha em videos.list: ${errorMessage(err)}`);
          ctx.logger.warn(`videos.list failed: ${errorMessage(err)}`, "youtube");
          return null;
        }
      };

      if (cur.stage === "search") {
        const queries = await getSetting<YouTubeQuery[]>(ctx.db, "youtube_queries", DEFAULT_YOUTUBE_QUERIES);
        const plan = planQueries(queries, limits.searchesPerRun, new Date(ctx.runStartedAt));
        const slice = plan.slice(cur.queryIndex, cur.queryIndex + SEARCHES_PER_STEP);
        const publishedAfter = new Date(ctx.now.getTime() - limits.lookbackDays * 86_400_000).toISOString();
        const idToQuery = new Map<string, YouTubeQuery>();
        let stopAll = false;
        let budgetOut = false;
        for (const query of slice) {
          if (result.requestsMade >= ctx.maxRequests) {
            result.truncated = true;
            break;
          }
          const reserved = await reserveDailyCalls(ctx.db, "youtube", "search.list", limits.dailySearchBudget, ctx.now, QUOTA_COST["search.list"]);
          if (!reserved) {
            result.truncated = true;
            budgetOut = true;
            result.warnings.push(`Orçamento diário de ${limits.dailySearchBudget} search.list esgotado; consultas restantes adiadas.`);
            ctx.logger.warn("daily search.list budget exhausted", "youtube");
            break;
          }
          result.requestsMade++;
          try {
            const ids = await client.search({
              q: query.q,
              regionCode: query.regionCode,
              relevanceLanguage: query.relevanceLanguage,
              publishedAfter,
              maxResults: limits.maxResultsPerSearch,
            });
            cur.searchOk++;
            // Kept under a separate prefix: YouTube results are excluded from analysis, so
            // "Brazil searched on YouTube" must NOT count as Brazilian coverage for the
            // independent Brazil-gap classification (it would turn excluded BR results
            // into a false "underexplored" signal).
            result.coverage.push(`youtube_api:${query.regionCode}:${query.category}`);
            for (const id of ids) if (!idToQuery.has(id)) idToQuery.set(id, query);
            ctx.logger.info(`search "${query.q}" [${query.regionCode}] → ${ids.length} vídeos`, "youtube");
          } catch (err) {
            cur.searchFailed++;
            if (isQuotaError(err)) {
              result.truncated = true;
              stopAll = true;
              result.warnings.push("Cota do YouTube excedida (403 quotaExceeded); execução interrompida.");
              ctx.logger.error("YouTube quota exceeded", "youtube");
              break;
            }
            if (isAuthError(err)) throw new Error("Chave do YouTube inválida ou API não ativada no projeto Google Cloud.");
            result.warnings.push(`Falha na consulta ${query.id}: ${errorMessage(err)}`);
            ctx.logger.warn(`search failed for ${query.id}: ${errorMessage(err)}`, "youtube");
          }
        }
        const ids = [...idToQuery.keys()];
        for (let i = 0; i < ids.length && i < 100; i += 50) {
          const ok = await fetchDetails(ids.slice(i, i + 50), (id) => idToQuery.get(id) ?? null);
          if (!ok) break;
        }
        const searchDone = cur.queryIndex + slice.length >= plan.length || budgetOut;
        if (stopAll && cur.searchOk === 0) {
          throw new Error(`Cota do YouTube excedida antes de qualquer busca concluída. ${result.warnings.join(" ")}`);
        }
        if (stopAll) {
          result.nextCursor = null;
        } else if (!searchDone) {
          result.nextCursor = { ...cur, queryIndex: cur.queryIndex + slice.length };
        } else {
          if (plan.length > 0 && cur.searchOk === 0 && cur.searchFailed > 0) {
            throw new Error(`Todas as ${cur.searchFailed} consultas ao YouTube falharam. ${result.warnings.join(" ")}`);
          }
          result.nextCursor = { ...cur, stage: "refresh", queryIndex: cur.queryIndex + slice.length };
        }
        return result;
      }

      // Refresh stage: keep stored API data current, and detect removed videos.
      const ids = await idsToRefresh(ctx.db, ctx.now);
      if (ids.length > 0) {
        const videos = await fetchDetails(ids, () => null);
        if (videos) {
          const returned = new Set(videos.map((v) => v.id));
          // Not returned anymore → deleted/private: stored API data must go (III.E.4.b).
          result.removeExternalIds = ids.filter((id) => !returned.has(id));
        }
      }
      result.nextCursor = ids.length === REFRESH_BATCH && cur.refreshSteps + 1 < MAX_REFRESH_STEPS ? { ...cur, refreshSteps: cur.refreshSteps + 1 } : null;
      return result;
    },
  };
}
