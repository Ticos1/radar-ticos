// API contract between the Worker (/api/*) and the frontend.
import type {
  BrazilStatus,
  Category,
  Confidence,
  ConnectorState,
  Country,
  Platform,
  ScanPhase,
  ScanStatus,
  ScanTrigger,
  SourceId,
  TrendStage,
} from "./domain";

export interface MetricValues {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
}

export interface DiscoveryDto {
  id: string;
  sourceId: SourceId;
  platform: Platform;
  externalId: string | null;
  url: string;
  normalizedUrl: string;
  title: string;
  description: string | null;
  authorName: string | null;
  country: Country | null;
  countryBasis: string | null;
  language: string | null;
  category: Category | null;
  publishedAt: string | null;
  discoveredAt: string;
  metricsUpdatedAt: string | null;
  metrics: MetricValues | null;
  licenseInfo: string | null;
  confidence: Confidence;
  evidence: string[];
  ingestMethod: "api" | "manual" | "demo";
  trendId: string | null;
  isDemo: boolean;
  /**
   * false → original third-party data (e.g. YouTube API Data): it may be displayed,
   * but it never feeds Radar Ticos' own analyses (grouping, stages, Brazil gap, score).
   */
  analysisAllowed: boolean;
  /** Policy governing the API data of this row, e.g. "youtube_api_services". null = independent data. */
  dataPolicy: string | null;
  /** When the API data was last fetched from the provider (UTC). */
  apiRefreshedAt: string | null;
}

export interface TrendDto {
  id: string;
  label: string;
  category: Category | null;
  stage: TrendStage;
  stageReason: string | null;
  keywords: string[];
  countries: Country[];
  discoveryCount: number;
  distinctCreators: number;
  internationalCount: number;
  brazilCount: number;
  brazilStatus: BrazilStatus;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  confidence: Confidence;
  isDemo: boolean;
}

export interface ScoreFactorDto {
  key: string;
  label: string;
  weight: number; // 0..1
  value: number | null; // 0..1, null = no data
  contribution: number | null; // points out of 100 (after renormalization)
  reason: string;
}

export interface OpportunityDto {
  id: string;
  trendId: string | null;
  title: string;
  score: number | null;
  coverage: number;
  factors: ScoreFactorDto[];
  brazilStatus: BrazilStatus;
  stage: TrendStage | null;
  status: "new" | "reviewing" | "saved" | "discarded";
  computedAt: string;
  isDemo: boolean;
}

export interface ConnectorStatusDto {
  id: SourceId;
  name: string;
  mode: "api" | "feed" | "manual";
  state: ConnectorState;
  message: string;
  setupSteps: string[];
  enabled: boolean;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  usage?: { operation: string; usedToday: number; dailyLimit: number }[];
}

export interface SourceRunResult {
  sourceId: SourceId;
  status: "success" | "failed" | "skipped" | "partial";
  message: string;
  discoveries: number;
  durationMs: number;
}

export interface ScanRunDto {
  id: string;
  trigger: ScanTrigger;
  status: ScanStatus;
  phase: ScanPhase;
  stepCount: number;
  heartbeatAt: string | null;
  lastStepMs: number | null;
  retentionDeleted: number;
  startedAt: string;
  finishedAt: string | null;
  sourcesAttempted: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  discoveriesNew: number;
  discoveriesUpdated: number;
  metricsSnapshots: number;
  trendsUpdated: number;
  opportunitiesScored: number;
  sourceResults: SourceRunResult[];
  log: { at: string; level: string; msg: string; source?: string }[];
  error: string | null;
}

export interface DistributionEntry {
  key: string;
  count: number;
}

export interface DashboardDto {
  generatedAt: string;
  includesDemo: boolean;
  totals: {
    discoveries: number;
    /** Discoveries usable by Radar Ticos' own analyses (independent evidence). */
    independentDiscoveries: number;
    /** Original YouTube API rows (display only). */
    youtubeOriginal: number;
    trends: number;
    opportunities: number;
    demoDiscoveries: number;
  };
  recentDiscoveries: DiscoveryDto[];
  featuredTrends: TrendDto[];
  opportunities: OpportunityDto[];
  /** Distributions are computed from independent evidence only. */
  byCountry: DistributionEntry[];
  byCategory: DistributionEntry[];
  lastScan: ScanRunDto | null;
  activeScan: ScanRunDto | null;
  connectors: ConnectorStatusDto[];
}

export interface ManualImportRequest {
  url: string;
  title: string;
  description?: string | null;
  authorName?: string | null;
  country?: Country | null;
  language?: string | null;
  category?: Category | null;
  publishedAt?: string | null;
  licenseInfo?: string | null;
  notes?: string | null;
  metrics?: Partial<MetricValues> | null;
  observedAt?: string | null;
}

export interface ManualImportResponse {
  discovery: DiscoveryDto;
  created: boolean;
  metricSnapshotRecorded: boolean;
}

export interface ScoringWeights {
  growth: number;
  recency: number;
  pokemonRelevance: number;
  originality: number;
  brazilGap: number;
  adaptationFeasibility: number;
}

export interface ApiError {
  error: string;
  details?: unknown;
  /** Present on 401/503: how to authenticate. */
  auth?: { accessConfigured: boolean; tokenConfigured: boolean };
}

export interface EnqueueScanResponse {
  run: ScanRunDto;
  created: boolean;
}
