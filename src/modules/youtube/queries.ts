import { isCategory, isCountry, type Category, type Country } from "../../shared/domain";

export interface YouTubeQuery {
  id: string;
  q: string;
  regionCode: Country;
  relevanceLanguage: string;
  category: Category;
}

type Row = [Country, string, Category, string];
const rows: Row[] = [
  ["US", "en", "ai_games", "pokemon game made with AI"],
  ["US", "en", "ai_videos", "pokemon AI animation"],
  ["US", "en", "fan_games", "pokemon fan game randomizer"],
  ["US", "en", "gameplay_challenges", "pokemon challenge new rules nuzlocke"],
  ["US", "en", "creative_formats", "pokemon experiment theory"],
  ["GB", "en", "ai_games", "pokemon AI generated game"],
  ["GB", "en", "ai_videos", "pokemon AI video"],
  ["GB", "en", "fan_games", "pokemon rom hack fan game"],
  ["GB", "en", "gameplay_challenges", "pokemon challenge run"],
  ["GB", "en", "creative_formats", "pokemon but every"],
  ["JP", "ja", "ai_games", "ポケモン AI ゲーム"],
  ["JP", "ja", "ai_videos", "ポケモン AI アニメ"],
  ["JP", "ja", "fan_games", "ポケモン 改造 ファンゲーム"],
  ["JP", "ja", "gameplay_challenges", "ポケモン 縛り 実況"],
  ["JP", "ja", "creative_formats", "ポケモン 検証"],
  ["KR", "ko", "ai_games", "포켓몬 AI 게임"],
  ["KR", "ko", "ai_videos", "포켓몬 AI 애니메이션"],
  ["KR", "ko", "fan_games", "포켓몬 팬게임"],
  ["KR", "ko", "gameplay_challenges", "포켓몬 챌린지"],
  ["KR", "ko", "creative_formats", "포켓몬 실험"],
  ["BR", "pt", "ai_games", "pokemon jogo feito com IA"],
  ["BR", "pt", "ai_videos", "pokemon animação IA"],
  ["BR", "pt", "fan_games", "pokemon fan game randomizer"],
  ["BR", "pt", "gameplay_challenges", "desafio pokemon nuzlocke"],
  ["BR", "pt", "creative_formats", "pokemon experimento teoria"],
];

/** Initial query plan (5 markets × 5 categories). Editable via settings key "youtube_queries". */
export const DEFAULT_YOUTUBE_QUERIES: YouTubeQuery[] = rows.map(([regionCode, relevanceLanguage, category, q]) => ({
  id: `${regionCode}-${category}`,
  q,
  regionCode,
  relevanceLanguage,
  category,
}));

/**
 * Picks `perRun` queries for the given UTC day, rotating through the list so
 * every market/category is covered over consecutive days without exceeding the
 * daily budget. Deterministic for a given day.
 */
export function planQueries(queries: YouTubeQuery[], perRun: number, now: Date): YouTubeQuery[] {
  if (queries.length === 0 || perRun <= 0) return [];
  const n = Math.min(perRun, queries.length);
  const dayIndex = Math.floor(now.getTime() / 86_400_000);
  const start = (dayIndex * n) % queries.length;
  return Array.from({ length: n }, (_, i) => queries[(start + i) % queries.length]!);
}

export function validateQueries(input: unknown): { ok: true; queries: YouTubeQuery[] } | { ok: false; error: string } {
  if (!Array.isArray(input) || input.length === 0 || input.length > 100) {
    return { ok: false, error: "Informe de 1 a 100 consultas" };
  }
  const out: YouTubeQuery[] = [];
  for (const [i, raw] of input.entries()) {
    const r = raw as Partial<YouTubeQuery>;
    if (typeof r.q !== "string" || r.q.trim().length < 2 || r.q.length > 200) return { ok: false, error: `Consulta ${i}: q inválido` };
    if (!isCountry(r.regionCode)) return { ok: false, error: `Consulta ${i}: regionCode inválido` };
    if (!isCategory(r.category)) return { ok: false, error: `Consulta ${i}: category inválida` };
    if (typeof r.relevanceLanguage !== "string" || !/^[a-z]{2}$/.test(r.relevanceLanguage)) {
      return { ok: false, error: `Consulta ${i}: relevanceLanguage deve ser ISO 639-1 (ex.: en, ja)` };
    }
    out.push({ id: `${r.regionCode}-${r.category}-${i}`, q: r.q.trim(), regionCode: r.regionCode, relevanceLanguage: r.relevanceLanguage, category: r.category });
  }
  return { ok: true, queries: out };
}
