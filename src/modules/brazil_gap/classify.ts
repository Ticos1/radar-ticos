import type { BrazilStatus } from "../../shared/domain";

export interface BrazilGapInput {
  /** Items of the trend from priority international markets (US, GB, JP, KR). */
  internationalCount: number;
  /** Items of the trend from Brazil (pt-BR comparison market). */
  brazilCount: number;
  /** Brazilian items published recently (e.g. last 30 days). */
  brazilRecentCount: number;
  /**
   * Whether the Brazilian market was actually searched for this category. Without
   * it, "no Brazilian results" means "not checked", not "gap".
   */
  brazilCoverageChecked: boolean;
}

export interface BrazilGapThresholds {
  emergingMaxCount: number;
  emergingMinRecentShare: number;
}

export const DEFAULT_BRAZIL_THRESHOLDS: BrazilGapThresholds = { emergingMaxCount: 5, emergingMinRecentShare: 0.6 };

export interface BrazilGapResult {
  status: BrazilStatus;
  reason: string;
}

/** Compares international and Brazilian evidence. Never claims an absolute gap. */
export function classifyBrazilGap(i: BrazilGapInput, t: BrazilGapThresholds = DEFAULT_BRAZIL_THRESHOLDS): BrazilGapResult {
  if (i.internationalCount === 0 && i.brazilCount === 0) {
    return { status: "insufficient_data", reason: "Sem evidências internacionais nem brasileiras classificadas por país." };
  }
  if (i.brazilCount === 0) {
    return i.brazilCoverageChecked
      ? {
          status: "underexplored",
          reason: `${i.internationalCount} evidência(s) internacional(is) e nenhuma no Brasil nas fontes verificadas.`,
        }
      : {
          status: "insufficient_data",
          reason: "O mercado brasileiro ainda não foi pesquisado para esta categoria; ausência de resultados não é evidência de lacuna.",
        };
  }
  if (i.internationalCount === 0) {
    return { status: "explored", reason: `${i.brazilCount} evidência(s) no Brasil e nenhuma internacional: formato já presente no Brasil.` };
  }
  const recentShare = i.brazilRecentCount / i.brazilCount;
  if (i.brazilCount <= 2 || (i.brazilCount <= t.emergingMaxCount && recentShare >= t.emergingMinRecentShare)) {
    return {
      status: "emerging_br",
      reason: `${i.brazilCount} evidência(s) no Brasil (${Math.round(recentShare * 100)}% recentes) contra ${i.internationalCount} internacionais.`,
    };
  }
  return {
    status: "explored",
    reason: `${i.brazilCount} evidências no Brasil: formato já explorado por criadores brasileiros.`,
  };
}
