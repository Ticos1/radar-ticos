// Individual scoring factors. Each returns a value in [0, 1] or null when there
// is not enough real data — null factors are excluded, never guessed.
import type { BrazilStatus } from "../../shared/domain";
import { DAY_MS } from "../core/time";

export interface FactorResult {
  value: number | null;
  reason: string;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export interface ViewSnapshot {
  observed_at: string;
  views: number | null;
}

/**
 * Observed growth: views gained per day between the first and the last snapshot
 * of each item (needs ≥ 2 snapshots at least 12h apart). Log scale:
 * 10 views/day ≈ 0.2, 1k/day ≈ 0.6, 100k/day = 1.0.
 */
export function growthFactor(histories: ViewSnapshot[][]): FactorResult {
  let best: number | null = null;
  for (const h of histories) {
    const pts = h.filter((p) => p.views !== null);
    if (pts.length < 2) continue;
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    const days = (Date.parse(last.observed_at) - Date.parse(first.observed_at)) / DAY_MS;
    if (days < 0.5) continue;
    const perDay = Math.max(0, (last.views! - first.views!) / days);
    if (best === null || perDay > best) best = perDay;
  }
  if (best === null) {
    return { value: null, reason: "Sem histórico suficiente de métricas (são necessárias ≥ 2 medições com 12h de intervalo)." };
  }
  return {
    value: round3(clamp01(Math.log10(1 + best) / 5)),
    reason: `Maior crescimento observado: ~${Math.round(best).toLocaleString("pt-BR")} visualizações/dia.`,
  };
}

/** Recency of the newest publication, with a 14-day half-life. */
export function recencyFactor(publishedDates: (string | null)[], now: string, halfLifeDays = 14): FactorResult {
  const valid = publishedDates.filter((d): d is string => !!d && !Number.isNaN(Date.parse(d)));
  if (valid.length === 0) return { value: null, reason: "Data de publicação desconhecida." };
  const newest = Math.max(...valid.map((d) => Date.parse(d)));
  const ageDays = Math.max(0, (Date.parse(now) - newest) / DAY_MS);
  return {
    value: round3(Math.pow(0.5, ageDays / halfLifeDays)),
    reason: `Publicação mais recente há ${Math.round(ageDays)} dia(s) (meia-vida de ${halfLifeDays} dias).`,
  };
}

const POKEMON_TERMS = [
  "pokemon",
  "pokémon",
  "ポケモン",
  "포켓몬",
  "pikachu",
  "nuzlocke",
  "pokedex",
  "pokédex",
  "randomizer",
  "shiny",
  "eevee",
  "charizard",
  "mewtwo",
  "gengar",
  "palworld", // adjacent; counted but relevance lowered below
];

/** Share of items whose original title/description explicitly mention Pokémon. */
export function pokemonRelevanceFactor(items: { title: string; description: string | null }[]): FactorResult {
  if (items.length === 0) return { value: null, reason: "Sem conteúdos." };
  let total = 0;
  for (const it of items) {
    const title = it.title.toLowerCase();
    const desc = (it.description ?? "").toLowerCase();
    const strong = POKEMON_TERMS.filter((t) => t !== "palworld");
    if (strong.some((t) => title.includes(t))) total += 1;
    else if (strong.some((t) => desc.includes(t))) total += 0.6;
    else if (title.includes("palworld") || desc.includes("palworld")) total += 0.2;
  }
  const value = round3(total / items.length);
  return { value, reason: `Menção explícita a Pokémon em ${Math.round(value * 100)}% (ponderado) dos títulos/descrições.` };
}

/**
 * Originality proxy: how few distinct creators already use this format.
 * 1 creator = 1.0, 4 = 0.5, 10 = 0.25. A heuristic, documented in docs/SCORING.md.
 */
export function originalityFactor(distinctCreators: number, discoveryCount: number): FactorResult {
  if (discoveryCount === 0) return { value: null, reason: "Sem conteúdos." };
  const n = Math.max(1, distinctCreators);
  return {
    value: round3(1 / (1 + (n - 1) / 3)),
    reason: `${distinctCreators} criador(es) identificado(s) usando o formato nas fontes verificadas.`,
  };
}

const BRAZIL_GAP_VALUES: Record<BrazilStatus, number | null> = {
  underexplored: 1,
  emerging_br: 0.7,
  explored: 0.2,
  insufficient_data: null,
};

export function brazilGapFactor(status: BrazilStatus, reason: string): FactorResult {
  return { value: BRAZIL_GAP_VALUES[status], reason };
}

/** Adaptation feasibility is a human judgement (0..1) — null until evaluated. */
export function adaptationFactor(manualValue: number | null | undefined): FactorResult {
  if (manualValue === null || manualValue === undefined) {
    return { value: null, reason: "Avaliação manual de viabilidade ainda não registrada." };
  }
  return { value: round3(clamp01(manualValue)), reason: "Avaliação manual de viabilidade." };
}
