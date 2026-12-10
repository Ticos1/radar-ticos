import type { MetricValues } from "../../shared/api";
import type { Category, Confidence, Country, Platform, SourceId } from "../../shared/domain";

/** Normalized input produced by connectors and the manual importer. */
export interface DiscoveryInput {
  sourceId: SourceId;
  platform: Platform;
  externalId: string | null;
  url: string;
  normalizedUrl: string;
  title: string;
  description: string | null;
  authorName: string | null;
  authorId: string | null;
  country: Country | null;
  countryBasis: string | null;
  language: string | null;
  category: Category | null;
  publishedAt: string | null;
  licenseInfo: string | null;
  confidence: Confidence;
  evidence: string[];
  ingestMethod: "api" | "manual" | "demo";
  isDemo: boolean;
  /**
   * Whether this evidence may feed Radar Ticos' own derived analyses (grouping,
   * stages, Brazil gap, opportunity score). Must be false for data whose terms forbid
   * derived metrics, e.g. YouTube API Data (Developer Policies III.E.4.h).
   */
  analysisAllowed: boolean;
  /** Policy governing the API data (e.g. "youtube_api_services"); null = independent data. */
  dataPolicy: string | null;
  /** "non_authorized" (API key) / "authorized" (OAuth user data) / null (not API data). */
  apiDataClass: "non_authorized" | "authorized" | null;
  /** Public metrics observed now. null fields = unavailable (never coerced to 0). */
  metrics: MetricValues | null;
  /** When the metrics were observed (defaults to ingestion time). */
  metricsObservedAt?: string | null;
}

export function emptyMetrics(): MetricValues {
  return { views: null, likes: null, comments: null, shares: null, saves: null };
}

export function hasAnyMetric(m: MetricValues | null | undefined): m is MetricValues {
  return !!m && Object.values(m).some((v) => v !== null && v !== undefined);
}

/** Converts an API value to a non-negative integer or null (absent ≠ 0). */
export function metricOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}
