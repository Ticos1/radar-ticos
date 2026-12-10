// Shared domain vocabulary used by the Worker and the frontend.
// Keep this file free of runtime-specific imports.

export const CATEGORIES = [
  "ai_games",
  "ai_videos",
  "fan_games",
  "gameplay_challenges",
  "creative_formats",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  ai_games: "Jogos Pokémon criados com IA",
  ai_videos: "Vídeos e animações com IA",
  fan_games: "Fan games, mods e randomizers",
  gameplay_challenges: "Desafios e mecânicas de gameplay",
  creative_formats: "Experimentos, teorias e formatos criativos",
};

/** Markets: four priority countries + Brazil as the comparison market. */
export const MARKETS = [
  { country: "US", locale: "en-US", label: "Estados Unidos", flag: "🇺🇸", role: "priority" },
  { country: "GB", locale: "en-GB", label: "Reino Unido", flag: "🇬🇧", role: "priority" },
  { country: "JP", locale: "ja-JP", label: "Japão", flag: "🇯🇵", role: "priority" },
  { country: "KR", locale: "ko-KR", label: "Coreia do Sul", flag: "🇰🇷", role: "priority" },
  { country: "BR", locale: "pt-BR", label: "Brasil", flag: "🇧🇷", role: "comparison" },
] as const;
export type Country = (typeof MARKETS)[number]["country"];
export const COUNTRIES: readonly Country[] = MARKETS.map((m) => m.country);
export const INTERNATIONAL_COUNTRIES: readonly Country[] = ["US", "GB", "JP", "KR"];

export const PLATFORMS = [
  "youtube",
  "tiktok",
  "instagram",
  "reddit",
  "itch",
  "github",
  "google_trends",
  "other",
] as const;
export type Platform = (typeof PLATFORMS)[number];

export const SOURCE_IDS = ["youtube", "tiktok", "reddit", "itch", "github", "google_trends", "manual"] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

/** Honest connector states. Nothing is reported as "working" unless it is. */
export type ConnectorState =
  | "ready" // implemented and configured; runs in the daily scan
  | "needs_credentials" // implemented, but a secret is missing
  | "manual_only" // no appropriate public API; data entered manually
  | "not_implemented" // architecture defined, integration planned for a later sprint
  | "disabled"; // turned off in settings

export type Confidence = "low" | "medium" | "high";

/** Discovery → trend lifecycle. A single item is never a proven trend. */
export const TREND_STAGES = ["individual", "recurring_format", "emerging", "consolidated"] as const;
export type TrendStage = (typeof TREND_STAGES)[number];
export const TREND_STAGE_LABELS: Record<TrendStage, string> = {
  individual: "Descoberta individual",
  recurring_format: "Formato recorrente",
  emerging: "Tendência emergente",
  consolidated: "Tendência consolidada",
};

export const BRAZIL_STATUSES = ["underexplored", "emerging_br", "explored", "insufficient_data"] as const;
export type BrazilStatus = (typeof BRAZIL_STATUSES)[number];
export const BRAZIL_STATUS_LABELS: Record<BrazilStatus, string> = {
  underexplored: "Pouco explorado nas fontes verificadas",
  emerging_br: "Emergente no Brasil",
  explored: "Já explorado",
  insufficient_data: "Dados insuficientes",
};

export type ScanStatus = "queued" | "running" | "success" | "partial" | "failed" | "no_sources" | "incomplete";
export const SCAN_PHASES = ["retention", "collect", "group", "trends", "score", "finalize", "done"] as const;
export type ScanPhase = (typeof SCAN_PHASES)[number];

/** Data governed by the YouTube API Services Developer Policies (III.E.4). */
export const YOUTUBE_DATA_POLICY = "youtube_api_services";
export type ScanTrigger = "cron" | "manual";

export function isCategory(v: unknown): v is Category {
  return typeof v === "string" && (CATEGORIES as readonly string[]).includes(v);
}
export function isCountry(v: unknown): v is Country {
  return typeof v === "string" && (COUNTRIES as readonly string[]).includes(v);
}
export function isPlatform(v: unknown): v is Platform {
  return typeof v === "string" && (PLATFORMS as readonly string[]).includes(v);
}
