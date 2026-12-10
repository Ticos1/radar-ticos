import type { Confidence, TrendStage } from "../../shared/domain";
import { DAY_MS } from "../core/time";

export interface TrendStats {
  discoveryCount: number;
  /** Distinct known creators (unknown authors are not counted, to avoid inflation). */
  distinctCreators: number;
  distinctCountries: number;
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  /** Items published in the last `recentWindowDays`. */
  recentCount: number;
}

export interface StageThresholds {
  recurringMinCreators: number;
  emergingMinCreators: number;
  emergingMinRecentShare: number;
  consolidatedMinCreators: number;
  consolidatedMinCountries: number;
  consolidatedMinSpanDays: number;
  recentWindowDays: number;
}

export const DEFAULT_STAGE_THRESHOLDS: StageThresholds = {
  recurringMinCreators: 2,
  emergingMinCreators: 3,
  emergingMinRecentShare: 0.5,
  consolidatedMinCreators: 6,
  consolidatedMinCountries: 2,
  consolidatedMinSpanDays: 45,
  recentWindowDays: 30,
};

export interface StageResult {
  stage: TrendStage;
  confidence: Confidence;
  reason: string;
}

/**
 * Differentiates individual discovery → recurring format → emerging trend →
 * consolidated trend. A single item (or a single creator) is never a trend.
 */
export function classifyTrendStage(s: TrendStats, t: StageThresholds = DEFAULT_STAGE_THRESHOLDS): StageResult {
  const creators = s.distinctCreators;
  if (s.discoveryCount < 2 || creators < t.recurringMinCreators) {
    return {
      stage: "individual",
      confidence: "low",
      reason:
        s.discoveryCount < 2
          ? "Apenas 1 conteúdo encontrado: um único item não comprova tendência."
          : `${s.discoveryCount} conteúdos, mas de ${creators} criador(es) identificado(s): ainda não é um formato recorrente.`,
    };
  }
  const spanDays =
    s.firstPublishedAt && s.lastPublishedAt ? (Date.parse(s.lastPublishedAt) - Date.parse(s.firstPublishedAt)) / DAY_MS : 0;
  const recentShare = s.discoveryCount > 0 ? s.recentCount / s.discoveryCount : 0;

  if (
    creators >= t.consolidatedMinCreators &&
    s.distinctCountries >= t.consolidatedMinCountries &&
    spanDays >= t.consolidatedMinSpanDays
  ) {
    return {
      stage: "consolidated",
      confidence: s.distinctCountries >= 3 ? "high" : "medium",
      reason: `${creators} criadores em ${s.distinctCountries} países ao longo de ${Math.round(spanDays)} dias.`,
    };
  }
  if (creators >= t.emergingMinCreators && recentShare >= t.emergingMinRecentShare) {
    return {
      stage: "emerging",
      confidence: "medium",
      reason: `${creators} criadores; ${Math.round(recentShare * 100)}% dos conteúdos publicados nos últimos ${t.recentWindowDays} dias.`,
    };
  }
  return {
    stage: "recurring_format",
    confidence: creators >= 3 ? "medium" : "low",
    reason: `Mesmo formato observado em ${creators} criadores diferentes.`,
  };
}
