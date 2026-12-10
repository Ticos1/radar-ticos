import { CATEGORY_LABELS, MARKETS, isCategory, type Country } from "../shared/domain";

const nf = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const df = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const dOnly = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeZone: "America/Sao_Paulo" });

/** null → "—" (unavailable), never "0". */
export const metric = (n: number | null | undefined) => (n === null || n === undefined ? "—" : nf.format(n));
export const dateTime = (iso: string | null | undefined) => (iso ? df.format(new Date(iso)) : "—");
export const date = (iso: string | null | undefined) => (iso ? dOnly.format(new Date(iso)) : "—");

export function relative(iso: string | null | undefined): string {
  if (!iso) return "nunca";
  const diff = Date.now() - Date.parse(iso);
  const min = Math.round(diff / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `há ${h} h`;
  return `há ${Math.round(h / 24)} dias`;
}

export function marketLabel(code: string): string {
  const m = MARKETS.find((x) => x.country === code);
  return m ? `${m.flag} ${m.label}` : code === "unknown" ? "País não identificado" : code;
}
export const marketFlag = (code: Country | null) => MARKETS.find((x) => x.country === code)?.flag ?? "🌐";

export function categoryLabel(code: string | null): string {
  if (!code || code === "unclassified") return "Sem categoria";
  return isCategory(code) ? CATEGORY_LABELS[code] : code;
}

export const PLATFORM_LABELS: Record<string, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  reddit: "Reddit",
  itch: "itch.io",
  github: "GitHub",
  google_trends: "Google Trends",
  other: "Outro site",
};

/** Only http(s) links are rendered as clickable (defence in depth against javascript: URLs). */
export function safeHref(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}
