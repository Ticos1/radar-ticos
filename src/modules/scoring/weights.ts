import type { ScoringWeights } from "../../shared/api";

export const DEFAULT_WEIGHTS: ScoringWeights = {
  growth: 0.25,
  recency: 0.2,
  pokemonRelevance: 0.2,
  originality: 0.15,
  brazilGap: 0.15,
  adaptationFeasibility: 0.05,
};

export const FACTOR_LABELS: Record<keyof ScoringWeights, string> = {
  growth: "Crescimento observado",
  recency: "Recência",
  pokemonRelevance: "Relevância Pokémon",
  originality: "Originalidade",
  brazilGap: "Lacuna no Brasil",
  adaptationFeasibility: "Viabilidade de adaptação",
};

export const FACTOR_KEYS = Object.keys(DEFAULT_WEIGHTS) as (keyof ScoringWeights)[];

/** Validates user-provided weights: all factors present, ≥ 0, summing to 1 (±0.001). */
export function validateWeights(input: unknown): { ok: true; weights: ScoringWeights } | { ok: false; error: string } {
  if (typeof input !== "object" || input === null) return { ok: false, error: "Pesos devem ser um objeto" };
  const obj = input as Record<string, unknown>;
  const weights = {} as ScoringWeights;
  for (const key of FACTOR_KEYS) {
    const v = obj[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) {
      return { ok: false, error: `Peso inválido para ${key} (use um número entre 0 e 1)` };
    }
    weights[key] = v;
  }
  const extra = Object.keys(obj).filter((k) => !FACTOR_KEYS.includes(k as keyof ScoringWeights));
  if (extra.length) return { ok: false, error: `Fatores desconhecidos: ${extra.join(", ")}` };
  const sum = FACTOR_KEYS.reduce((s, k) => s + weights[k], 0);
  if (Math.abs(sum - 1) > 0.001) return { ok: false, error: `A soma dos pesos deve ser 1 (atual: ${sum.toFixed(3)})` };
  return { ok: true, weights };
}
