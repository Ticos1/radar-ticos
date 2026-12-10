-- RADAR TICOS — initial schema (Sprint 1)
-- Conventions:
--   * All timestamps are ISO-8601 strings in UTC (e.g. 2026-12-10T09:00:00.000Z).
--   * Metrics that are unavailable are stored as NULL, never as 0.
--   * Deduplication: UNIQUE(normalized_url) and UNIQUE(platform, external_id).
--   * is_demo = 1 marks demonstration data; the dashboard labels it explicitly.

-- Data sources / connectors -------------------------------------------------
CREATE TABLE sources (
  id                    TEXT PRIMARY KEY,          -- youtube, tiktok, reddit, itch, github, google_trends, manual
  name                  TEXT NOT NULL,
  mode                  TEXT NOT NULL CHECK (mode IN ('api', 'feed', 'manual')),
  enabled               INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  requires_credentials  INTEGER NOT NULL DEFAULT 0 CHECK (requires_credentials IN (0, 1)),
  notes                 TEXT,
  last_run_at           TEXT,
  last_success_at       TEXT,
  last_error            TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

-- Individual pieces of content found by a connector or imported manually ---
CREATE TABLE discoveries (
  id                    TEXT PRIMARY KEY,
  source_id             TEXT NOT NULL REFERENCES sources(id),
  platform              TEXT NOT NULL,
  external_id           TEXT,                      -- platform id (e.g. YouTube videoId) when known
  url                   TEXT NOT NULL,             -- URL as given / returned
  normalized_url        TEXT NOT NULL,             -- canonical form used for dedup
  title_original        TEXT NOT NULL,
  description_original  TEXT,
  author_name           TEXT,
  author_id             TEXT,
  country               TEXT,                      -- ISO 3166-1 alpha-2 (market), NULL if unknown
  country_basis         TEXT,                      -- how the country was determined (e.g. 'search_region', 'manual')
  language              TEXT,                      -- BCP 47, NULL if unknown
  category              TEXT,                      -- one of the 5 monitored categories, NULL if unclassified
  published_at          TEXT,
  discovered_at         TEXT NOT NULL,
  metrics_updated_at    TEXT,
  license_info          TEXT,                      -- license / usage conditions when identifiable
  confidence            TEXT NOT NULL DEFAULT 'low' CHECK (confidence IN ('low', 'medium', 'high')),
  evidence_notes        TEXT,                      -- JSON array of strings explaining provenance
  ingest_method         TEXT NOT NULL CHECK (ingest_method IN ('api', 'manual', 'demo')),
  trend_id              TEXT REFERENCES trends(id) ON DELETE SET NULL,
  is_demo               INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_discoveries_normalized_url ON discoveries(normalized_url);
CREATE UNIQUE INDEX ux_discoveries_platform_external ON discoveries(platform, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX ix_discoveries_discovered_at ON discoveries(discovered_at DESC);
CREATE INDEX ix_discoveries_category ON discoveries(category);
CREATE INDEX ix_discoveries_country ON discoveries(country);
CREATE INDEX ix_discoveries_trend ON discoveries(trend_id);

-- Append-only history of public metrics (enables temporal comparison) -------
CREATE TABLE discovery_metrics (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  discovery_id  TEXT NOT NULL REFERENCES discoveries(id) ON DELETE CASCADE,
  observed_at   TEXT NOT NULL,
  views         INTEGER,   -- NULL = not available (hidden or not provided)
  likes         INTEGER,
  comments      INTEGER,
  shares        INTEGER,
  saves         INTEGER,
  origin        TEXT NOT NULL CHECK (origin IN ('api', 'manual', 'demo')),
  is_demo       INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1))
);
CREATE INDEX ix_metrics_discovery_observed ON discovery_metrics(discovery_id, observed_at);

-- Groups of similar content (format / trend candidates) --------------------
CREATE TABLE trends (
  id                  TEXT PRIMARY KEY,
  label               TEXT NOT NULL,
  category            TEXT,
  stage               TEXT NOT NULL CHECK (stage IN ('individual', 'recurring_format', 'emerging', 'consolidated')),
  signature           TEXT NOT NULL,              -- keyword signature used to match new content
  keywords            TEXT,                       -- JSON array
  countries           TEXT,                       -- JSON array of countries with evidence
  discovery_count     INTEGER NOT NULL DEFAULT 0,
  distinct_creators   INTEGER NOT NULL DEFAULT 0,
  international_count INTEGER NOT NULL DEFAULT 0,
  brazil_count        INTEGER NOT NULL DEFAULT 0,
  brazil_status       TEXT NOT NULL DEFAULT 'insufficient_data'
                      CHECK (brazil_status IN ('underexplored', 'emerging_br', 'explored', 'insufficient_data')),
  first_seen_at       TEXT,
  last_seen_at        TEXT,
  confidence          TEXT NOT NULL DEFAULT 'low' CHECK (confidence IN ('low', 'medium', 'high')),
  stage_reason        TEXT,
  is_demo             INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_trends_signature ON trends(signature, is_demo);
CREATE INDEX ix_trends_stage ON trends(stage);

CREATE TABLE trend_evidence (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  trend_id      TEXT NOT NULL REFERENCES trends(id) ON DELETE CASCADE,
  discovery_id  TEXT NOT NULL REFERENCES discoveries(id) ON DELETE CASCADE,
  market        TEXT NOT NULL CHECK (market IN ('international', 'brazil', 'unknown')),
  similarity    REAL,
  created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_trend_evidence ON trend_evidence(trend_id, discovery_id);

-- Scored opportunities for the Brazilian audience ---------------------------
CREATE TABLE opportunities (
  id              TEXT PRIMARY KEY,
  trend_id        TEXT REFERENCES trends(id) ON DELETE CASCADE,
  discovery_id    TEXT REFERENCES discoveries(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  score           INTEGER CHECK (score IS NULL OR (score BETWEEN 0 AND 100)), -- NULL = insufficient data
  score_breakdown TEXT NOT NULL,                  -- JSON: per-factor value, weight, contribution, reason
  coverage        REAL NOT NULL,                  -- share of weight backed by real data (0..1)
  adaptation_feasibility REAL CHECK (adaptation_feasibility IS NULL OR (adaptation_feasibility BETWEEN 0 AND 1)), -- manual judgement
  summary         TEXT,                           -- human-readable explanation of the score
  brazil_status   TEXT NOT NULL
                  CHECK (brazil_status IN ('underexplored', 'emerging_br', 'explored', 'insufficient_data')),
  status          TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'saved', 'discarded')),
  computed_at     TEXT NOT NULL,
  is_demo         INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_opportunities_trend ON opportunities(trend_id) WHERE trend_id IS NOT NULL;
CREATE INDEX ix_opportunities_score ON opportunities(score DESC);

CREATE TABLE saved_ideas (
  id               TEXT PRIMARY KEY,
  opportunity_id   TEXT REFERENCES opportunities(id) ON DELETE SET NULL,
  discovery_id     TEXT REFERENCES discoveries(id) ON DELETE SET NULL,
  title            TEXT NOT NULL,
  notes            TEXT,
  adaptation_plan  TEXT,
  status           TEXT NOT NULL DEFAULT 'idea' CHECK (status IN ('idea', 'planned', 'recorded', 'published', 'dropped')),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

CREATE TABLE experiments (
  id             TEXT PRIMARY KEY,
  saved_idea_id  TEXT REFERENCES saved_ideas(id) ON DELETE SET NULL,
  title          TEXT NOT NULL,
  hypothesis     TEXT,
  platform       TEXT,
  published_url  TEXT,
  published_at   TEXT,
  result_notes   TEXT,
  metrics        TEXT,                            -- JSON, observed manually
  status         TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'running', 'done')),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

-- Daily (or manual) scan executions -----------------------------------------
CREATE TABLE scan_runs (
  id                   TEXT PRIMARY KEY,
  trigger              TEXT NOT NULL CHECK (trigger IN ('cron', 'manual')),
  status               TEXT NOT NULL CHECK (status IN ('running', 'success', 'partial', 'failed', 'no_sources', 'incomplete')),
  started_at           TEXT NOT NULL,
  finished_at          TEXT,
  sources_attempted    INTEGER NOT NULL DEFAULT 0,
  sources_succeeded    INTEGER NOT NULL DEFAULT 0,
  sources_failed       INTEGER NOT NULL DEFAULT 0,
  discoveries_new      INTEGER NOT NULL DEFAULT 0,
  discoveries_updated  INTEGER NOT NULL DEFAULT 0,
  metrics_snapshots    INTEGER NOT NULL DEFAULT 0,
  trends_updated       INTEGER NOT NULL DEFAULT 0,
  opportunities_scored INTEGER NOT NULL DEFAULT 0,
  source_results       TEXT,                      -- JSON per source
  log                  TEXT,                      -- JSON array of log lines
  error                TEXT
);
CREATE INDEX ix_scan_runs_started ON scan_runs(started_at DESC);

-- Key/value settings (JSON values) — also holds the scan lock ---------------
CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Per-day external API usage, for quota budgets and alerts ------------------
CREATE TABLE api_usage (
  source_id   TEXT NOT NULL,
  operation   TEXT NOT NULL,                      -- e.g. 'search.list', 'videos.list'
  day         TEXT NOT NULL,                      -- UTC date YYYY-MM-DD
  calls       INTEGER NOT NULL DEFAULT 0,
  units       INTEGER NOT NULL DEFAULT 0,         -- provider quota units
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (source_id, operation, day)
);

-- Seed data: connector registry (states are computed at runtime) -----------
INSERT INTO sources (id, name, mode, enabled, requires_credentials, notes, created_at, updated_at) VALUES
  ('youtube',       'YouTube Data API v3',    'api',    1, 1, 'Official API. Requires YOUTUBE_API_KEY secret. Internal budget of 20 search.list/day.', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('tiktok',        'TikTok (Creative Center)', 'manual', 1, 0, 'No appropriate public API for automation. Manual URL import only.', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('reddit',        'Reddit',                 'api',    1, 1, 'Official OAuth API (Data API terms). Planned for a later sprint.', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('itch',          'itch.io',                'feed',   1, 0, 'Public RSS/feeds where permitted. Planned for a later sprint.', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('github',        'GitHub',                 'api',    1, 0, 'Official REST search API. Planned for a later sprint.', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('google_trends', 'Google Trends',          'manual', 1, 0, 'No official public API; manual observation only for now.', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('manual',        'Importação manual',      'manual', 1, 0, 'Links registered by hand (TikTok, Instagram, any URL).', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z');
