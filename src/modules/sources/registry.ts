import type { ConnectorStatusDto } from "../../shared/api";
import type { SourceId } from "../../shared/domain";
import type { AppEnv } from "../../worker/env";
import { githubConnector } from "../github/connector";
import { itchConnector } from "../itch/connector";
import { redditConnector } from "../reddit/connector";
import { tiktokConnector } from "../tiktok/connector";
import { googleTrendsConnector } from "../trends/connector";
import { createYouTubeConnector, youtubeLimits } from "../youtube/connector";
import { usageToday } from "./usage";
import type { SourceConnector } from "./connector";

export interface RegistryOptions {
  youtubeRefreshIds?: string[];
}

/** All automated/planned connectors. "manual" import is not a connector. */
export function buildConnectors(opts: RegistryOptions = {}): SourceConnector[] {
  return [
    createYouTubeConnector({ refreshIds: opts.youtubeRefreshIds ?? [] }),
    tiktokConnector,
    redditConnector,
    itchConnector,
    githubConnector,
    googleTrendsConnector,
  ];
}

interface SourceRow {
  id: SourceId;
  name: string;
  mode: "api" | "feed" | "manual";
  enabled: number;
  last_run_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
}

export async function connectorStatuses(db: D1Database, env: AppEnv, now: Date): Promise<ConnectorStatusDto[]> {
  const { results } = await db.prepare("SELECT id, name, mode, enabled, last_run_at, last_success_at, last_error FROM sources").all<SourceRow>();
  const rows = new Map(results.map((r) => [r.id, r]));
  const out: ConnectorStatusDto[] = [];
  for (const c of buildConnectors()) {
    const row = rows.get(c.id);
    const d = c.describe(env);
    const enabled = row ? row.enabled === 1 : true;
    const dto: ConnectorStatusDto = {
      id: c.id,
      name: c.name,
      mode: c.mode,
      state: enabled ? d.state : "disabled",
      message: enabled ? d.message : "Desativado nas configurações.",
      setupSteps: d.setupSteps,
      enabled,
      lastRunAt: row?.last_run_at ?? null,
      lastSuccessAt: row?.last_success_at ?? null,
      lastError: row?.last_error ?? null,
    };
    if (c.id === "youtube") {
      const usage = await usageToday(db, "youtube", now);
      const limits = youtubeLimits(env);
      dto.usage = [
        { operation: "search.list", usedToday: usage.get("search.list")?.calls ?? 0, dailyLimit: limits.dailySearchBudget },
      ];
    }
    out.push(dto);
  }
  const manual = rows.get("manual");
  out.push({
    id: "manual",
    name: "Importação manual",
    mode: "manual",
    state: "ready",
    message: "Disponível: cadastre links de TikTok, Instagram ou qualquer URL observada.",
    setupSteps: [],
    enabled: true,
    lastRunAt: manual?.last_run_at ?? null,
    lastSuccessAt: manual?.last_success_at ?? null,
    lastError: null,
  });
  return out;
}

export async function enabledSourceIds(db: D1Database): Promise<Set<string>> {
  const { results } = await db.prepare("SELECT id FROM sources WHERE enabled = 1").all<{ id: string }>();
  return new Set(results.map((r) => r.id));
}
