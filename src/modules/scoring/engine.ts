import type { ScoreFactorDto, ScoringWeights } from "../../shared/api";
import type { FactorResult } from "./factors";
import { FACTOR_KEYS, FACTOR_LABELS } from "./weights";

export type FactorInputs = Record<keyof ScoringWeights, FactorResult>;

export interface ScoreResult {
  /** 0..100, or null when the data coverage is below the minimum. */
  score: number | null;
  /** Share of total weight backed by real data. */
  coverage: number;
  factors: ScoreFactorDto[];
  summary: string;
}

/** Minimum share of the weight that must be backed by data to produce a score. */
export const DEFAULT_MIN_COVERAGE = 0.6;

/**
 * Explainable weighted score. Missing factors are excluded and the remaining
 * weights are renormalized, but only when enough weight is covered by real data;
 * otherwise the score is null ("Dados insuficientes"). No value is invented.
 */
export function computeScore(inputs: FactorInputs, weights: ScoringWeights, minCoverage = DEFAULT_MIN_COVERAGE): ScoreResult {
  const totalWeight = FACTOR_KEYS.reduce((s, k) => s + weights[k], 0);
  const availableWeight = FACTOR_KEYS.reduce((s, k) => s + (inputs[k].value !== null ? weights[k] : 0), 0);
  const coverage = totalWeight > 0 ? round(availableWeight / totalWeight, 3) : 0;
  const enough = availableWeight > 0 && coverage + 1e-9 >= minCoverage;

  const factors: ScoreFactorDto[] = FACTOR_KEYS.map((key) => {
    const { value, reason } = inputs[key];
    const contribution = enough && value !== null ? round((100 * weights[key] * value) / availableWeight, 1) : null;
    return { key, label: FACTOR_LABELS[key], weight: weights[key], value, contribution, reason };
  });

  if (!enough) {
    const missing = factors.filter((f) => f.value === null).map((f) => f.label);
    return {
      score: null,
      coverage,
      factors,
      summary: `Dados insuficientes: apenas ${Math.round(coverage * 100)}% do peso tem dados reais (mínimo ${Math.round(
        minCoverage * 100,
      )}%). Faltam: ${missing.join(", ")}.`,
    };
  }
  const raw = FACTOR_KEYS.reduce((s, k) => s + (inputs[k].value !== null ? weights[k] * inputs[k].value! : 0), 0);
  const score = Math.round((100 * raw) / availableWeight);
  const missing = factors.filter((f) => f.value === null).map((f) => f.label);
  return {
    score,
    coverage,
    factors,
    summary:
      missing.length === 0
        ? `Pontuação ${score}/100 com todos os fatores.`
        : `Pontuação ${score}/100 com ${Math.round(coverage * 100)}% do peso coberto; pesos renormalizados sem: ${missing.join(", ")}.`,
  };
}

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
