import { describe, expect, it } from "vitest";
import { computeScore, type FactorInputs } from "../src/modules/scoring/engine";
import { growthFactor, originalityFactor, pokemonRelevanceFactor, recencyFactor } from "../src/modules/scoring/factors";
import { DEFAULT_WEIGHTS, validateWeights } from "../src/modules/scoring/weights";

const f = (value: number | null) => ({ value, reason: "test" });
const all = (v: number | null): FactorInputs => ({
  growth: f(v),
  recency: f(v),
  pokemonRelevance: f(v),
  originality: f(v),
  brazilGap: f(v),
  adaptationFeasibility: f(v),
});

describe("scoring weights", () => {
  it("uses the Sprint 1 initial weights summing to 100%", () => {
    expect(DEFAULT_WEIGHTS).toEqual({ growth: 0.25, recency: 0.2, pokemonRelevance: 0.2, originality: 0.15, brazilGap: 0.15, adaptationFeasibility: 0.05 });
    expect(validateWeights(DEFAULT_WEIGHTS).ok).toBe(true);
  });
  it("rejects weights that do not sum to 1, negatives or unknown keys", () => {
    expect(validateWeights({ ...DEFAULT_WEIGHTS, growth: 0.5 }).ok).toBe(false);
    expect(validateWeights({ ...DEFAULT_WEIGHTS, growth: -0.25, recency: 0.7 }).ok).toBe(false);
    expect(validateWeights({ ...DEFAULT_WEIGHTS, extra: 0 }).ok).toBe(false);
  });
});

describe("computeScore", () => {
  it("gives 100 when all factors are maximal and 0 when all are zero", () => {
    expect(computeScore(all(1), DEFAULT_WEIGHTS).score).toBe(100);
    expect(computeScore(all(0), DEFAULT_WEIGHTS).score).toBe(0);
  });

  it("explains each factor and contributions add up to the score", () => {
    const r = computeScore({ ...all(0.5), growth: f(1) }, DEFAULT_WEIGHTS);
    expect(r.factors).toHaveLength(6);
    const sum = r.factors.reduce((s, x) => s + (x.contribution ?? 0), 0);
    expect(Math.abs(sum - r.score!)).toBeLessThanOrEqual(1);
    expect(r.factors.find((x) => x.key === "growth")?.label).toBe("Crescimento observado");
  });

  it("does not invent a score when coverage is below the minimum", () => {
    const r = computeScore({ ...all(null), pokemonRelevance: f(1), recency: f(1) }, DEFAULT_WEIGHTS); // 40% coverage
    expect(r.score).toBeNull();
    expect(r.coverage).toBeCloseTo(0.4);
    expect(r.summary).toMatch(/Dados insuficientes/);
    expect(r.factors.every((x) => x.contribution === null)).toBe(true);
  });

  it("renormalizes missing factors when coverage is enough, and says so", () => {
    const r = computeScore({ ...all(1), adaptationFeasibility: f(null), growth: f(null) }, DEFAULT_WEIGHTS); // 70%
    expect(r.score).toBe(100);
    expect(r.coverage).toBeCloseTo(0.7);
    expect(r.summary).toMatch(/renormalizados/);
  });
});

describe("factors", () => {
  const now = "2026-12-10T00:00:00.000Z";
  it("growth needs at least two snapshots 12h apart, and never treats missing views as zero", () => {
    expect(growthFactor([[{ observed_at: now, views: 100 }]]).value).toBeNull();
    expect(growthFactor([[{ observed_at: now, views: null }, { observed_at: "2026-12-12T00:00:00.000Z", views: null }]]).value).toBeNull();
    const g = growthFactor([[{ observed_at: "2026-12-08T00:00:00.000Z", views: 0 }, { observed_at: now, views: 200_000 }]]);
    expect(g.value).toBeCloseTo(1, 1); // 100k/day
  });
  it("recency halves every 14 days and is null without dates", () => {
    expect(recencyFactor(["2026-11-26T00:00:00.000Z"], now).value).toBeCloseTo(0.5);
    expect(recencyFactor([null], now).value).toBeNull();
  });
  it("pokemon relevance detects multilingual mentions", () => {
    expect(pokemonRelevanceFactor([{ title: "ポケモン AI ゲーム", description: null }]).value).toBe(1);
    expect(pokemonRelevanceFactor([{ title: "Random game", description: "made with pokémon assets" }]).value).toBe(0.6);
    expect(pokemonRelevanceFactor([{ title: "Cooking video", description: null }]).value).toBe(0);
  });
  it("originality decreases as more creators use the format", () => {
    expect(originalityFactor(1, 1).value).toBe(1);
    expect(originalityFactor(4, 4).value).toBe(0.5);
  });
});
