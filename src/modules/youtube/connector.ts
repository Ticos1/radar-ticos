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

export function videoToDiscovery(v: YtVideo, query: YouTubeQuery | null, observedAt: string): DiscoveryInput | null {
  const s = v.snippet;
  if (!s?.title || !v.id) return null;
  const language = s.defaultAudioLanguage ?? s.defaultLanguage ?? null;
  const evidence = ["Dados obtidos da YouTube Data API v3 (oficial)."];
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

export interface YouTubeCollectOptions {
  /** YouTube video ids already stored, whose metrics should be refreshed. */
  refreshIds?: string[];
}

export function createYouTubeConnector(opts: YouTubeCollectOptions = {}): SourceConnector {
  return {
    id: "youtube",
    name: "YouTube Data API v3",
    mode: "api",
    describe(env: AppEnv): ConnectorDescription {
      const limits = youtubeLimits(env);
      if (!env.YOUTUBE_API_KEY) {
        return {
          state: "needs_credentials",
          message: "Integração pronta, mas a chave YOUTUBE_API_KEY não está configurada. Nenhum dado do YouTube é coletado.",
          setupSteps: [
            "Criar um projeto no Google Cloud Console (gratuito, sem cartão para a cota padrão).",
            "Ativar “YouTube Data API v3” em APIs e serviços.",
            "Criar uma chave de API e restringi-la à YouTube Data API v3.",
            "Executar: npx wrangler secret put YOUTUBE_API_KEY",
          ],
        };
      }
      return {
        state: "ready",
        message: `Configurado. Orçamento interno: ${limits.dailySearchBudget} search.list/dia, ${limits.searchesPerRun} por execução.`,
        setupSteps: [],
      };
    },
    async collect(ctx: CollectContext): Promise<CollectResult> {
      const apiKey = ctx.env.YOUTUBE_API_KEY;
      if (!apiKey) throw new Error("YOUTUBE_API_KEY ausente");
      const limits = youtubeLimits(ctx.env);
      const client = new YouTubeClient(apiKey, ctx.fetcher);
      const queries = await getSetting<YouTubeQuery[]>(ctx.db, "youtube_queries", DEFAULT_YOUTUBE_QUERIES);
      const plan = planQueries(queries, limits.searchesPerRun, ctx.now);
      const result: CollectResult = { items: [], truncated: false, warnings: [], coverage: [], requestsMade: 0 };
      const publishedAfter = new Date(ctx.now.getTime() - limits.lookbackDays * 86_400_000).toISOString();

      const idToQuery = new Map<string, YouTubeQuery>();
      let searchFailures = 0;
      let searchesDone = 0;
      for (const query of plan) {
        if (result.requestsMade >= ctx.maxRequests) {
          result.truncated = true;
          result.warnings.push("Limite de requisições por execução atingido.");
          break;
        }
        const reserved = await reserveDailyCalls(ctx.db, "youtube", "search.list", limits.dailySearchBudget, ctx.now, QUOTA_COST["search.list"]);
        if (!reserved) {
          result.truncated = true;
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
          searchesDone++;
          result.coverage.push(`${query.regionCode}:${query.category}`);
          for (const id of ids) if (!idToQuery.has(id)) idToQuery.set(id, query);
          ctx.logger.info(`search "${query.q}" [${query.regionCode}] → ${ids.length} vídeos`, "youtube");
        } catch (err) {
          searchFailures++;
          if (isQuotaError(err)) {
            result.truncated = true;
            result.warnings.push("Cota do YouTube excedida (403 quotaExceeded); execução interrompida.");
            ctx.logger.error("YouTube quota exceeded", "youtube");
            break;
          }
          if (isAuthError(err)) {
            throw new Error("Chave do YouTube inválida ou API não ativada no projeto Google Cloud.");
          }
          result.warnings.push(`Falha na consulta ${query.id}: ${errorMessage(err)}`);
          ctx.logger.warn(`search failed for ${query.id}: ${errorMessage(err)}`, "youtube");
        }
      }
      if (plan.length > 0 && searchesDone === 0 && searchFailures > 0) {
        throw new Error(`Todas as ${searchFailures} consultas ao YouTube falharam. ${result.warnings.join(" ")}`);
      }

      // Details + public metrics, in batches of 50 (1 quota unit each). Also refresh
      // metrics of recent videos already stored, to build the metric history.
      const refresh = (opts.refreshIds ?? []).filter((id) => !idToQuery.has(id));
      const allIds = [...idToQuery.keys(), ...refresh];
      const observedAt = ctx.now.toISOString();
      for (let i = 0; i < allIds.length; i += 50) {
        if (result.requestsMade >= ctx.maxRequests) {
          result.truncated = true;
          result.warnings.push("Limite de requisições atingido antes de atualizar todas as métricas.");
          break;
        }
        const chunk = allIds.slice(i, i + 50);
        result.requestsMade++;
        try {
          const videos = await client.videos(chunk);
          await recordCalls(ctx.db, "youtube", "videos.list", ctx.now, 1, QUOTA_COST["videos.list"]);
          for (const v of videos) {
            const d = videoToDiscovery(v, idToQuery.get(v.id) ?? null, observedAt);
            if (d) result.items.push(d);
          }
        } catch (err) {
          if (isQuotaError(err)) {
            result.truncated = true;
            result.warnings.push("Cota do YouTube excedida durante videos.list.");
            break;
          }
          result.truncated = true;
          result.warnings.push(`Falha em videos.list: ${errorMessage(err)}`);
          ctx.logger.warn(`videos.list failed: ${errorMessage(err)}`, "youtube");
        }
      }
      return result;
    },
  };
}
