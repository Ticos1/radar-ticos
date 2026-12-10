import type { Category, Country } from "../../shared/domain";
import { normalizeUrl } from "../discovery/normalize-url";
import { upsertDiscoveries } from "../discovery/repository";
import type { DiscoveryInput } from "../discovery/types";

/**
 * DEMONSTRATION DATA. Every row is flagged is_demo = 1, titles start with
 * "[DEMO]" and URLs use the reserved .invalid TLD so they can never be confused
 * with real content. Used only to preview the interface; removable at any time.
 */
type DemoRow = [string, Category, Country, string, number, number | null];
const DEMO_ROWS: DemoRow[] = [
  ["[DEMO] Pokémon roguelike gerado por IA", "ai_games", "US", "Criador Demo A", 3, 12000],
  ["[DEMO] Pokémon roguelike gerado por IA — parte 2", "ai_games", "GB", "Criador Demo B", 6, 8000],
  ["[DEMO] Roguelike Pokémon IA desafio", "ai_games", "JP", "Criador Demo C", 9, null],
  ["[DEMO] Animação IA: lendários estilo anime", "ai_videos", "KR", "Criador Demo D", 2, 45000],
  ["[DEMO] Nuzlocke com regra de tipos aleatórios", "gameplay_challenges", "US", "Criador Demo E", 12, 30000],
  ["[DEMO] Nuzlocke com regra de tipos aleatórios BR", "gameplay_challenges", "BR", "Criador Demo F", 20, 5000],
  ["[DEMO] Randomizer fan game teste", "fan_games", "JP", "Criador Demo G", 30, null],
];

export async function seedDemoData(db: D1Database, now: Date): Promise<number> {
  const nowIso = now.toISOString();
  const inputs: DiscoveryInput[] = DEMO_ROWS.map(([title, category, country, author, ageDays, views], i) => {
    const url = `https://demo.radar-ticos.invalid/item/${i + 1}`;
    return {
      sourceId: "manual",
      platform: "other",
      externalId: null,
      url,
      normalizedUrl: normalizeUrl(url).normalizedUrl,
      title,
      description: "DADO DE DEMONSTRAÇÃO — não corresponde a nenhum conteúdo real.",
      authorName: author,
      authorId: null,
      country,
      countryBasis: "demo",
      language: null,
      category,
      publishedAt: new Date(now.getTime() - ageDays * 86_400_000).toISOString(),
      licenseInfo: null,
      confidence: "low",
      evidence: ["DADO DE DEMONSTRAÇÃO."],
      ingestMethod: "demo",
      isDemo: true,
      analysisAllowed: true,
      dataPolicy: null,
      apiDataClass: null,
      metrics: views === null ? null : { views, likes: null, comments: null, shares: null, saves: null },
      metricsObservedAt: nowIso,
    };
  });
  const res = await upsertDiscoveries(db, inputs, nowIso);
  return res.created;
}

export async function clearDemoData(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM opportunities WHERE is_demo = 1"),
    db.prepare("DELETE FROM discovery_metrics WHERE is_demo = 1"),
    db.prepare("DELETE FROM discoveries WHERE is_demo = 1"),
    db.prepare("DELETE FROM trends WHERE is_demo = 1"),
  ]);
}
