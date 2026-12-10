-- RADAR TICOS — pre-deploy hardening
-- A2: provenance + YouTube API Services retention (III.E.4)
-- M1: stored URLs always carry a protocol
-- M2: persistent, resumable, step-based scan runs
-- M3: rate limiting counters

-- A2 — provenance of each discovery ---------------------------------------
-- analysis_allowed = 0 → data may be DISPLAYED as original data but must never
-- feed Radar Ticos' own derived analyses (grouping, stages, Brazil gap, score).
ALTER TABLE discoveries ADD COLUMN analysis_allowed INTEGER NOT NULL DEFAULT 1 CHECK (analysis_allowed IN (0, 1));
-- Policy that governs the row's API data, e.g. 'youtube_api_services'. NULL = independent data.
ALTER TABLE discoveries ADD COLUMN data_policy TEXT;
-- 'non_authorized' (API key, no user credentials) or 'authorized' (OAuth user data).
ALTER TABLE discoveries ADD COLUMN api_data_class TEXT CHECK (api_data_class IS NULL OR api_data_class IN ('non_authorized', 'authorized'));
-- Last time the API data in this row was fetched from the API (UTC). Drives the 30-day rule.
ALTER TABLE discoveries ADD COLUMN api_refreshed_at TEXT;

ALTER TABLE discovery_metrics ADD COLUMN data_policy TEXT;

-- Backfill rows that came from the YouTube Data API (none exist before the first deploy,
-- but local databases may have them).
UPDATE discoveries
   SET analysis_allowed = 0,
       data_policy = 'youtube_api_services',
       api_data_class = 'non_authorized',
       api_refreshed_at = COALESCE(metrics_updated_at, updated_at)
 WHERE source_id = 'youtube' AND ingest_method = 'api';
UPDATE discovery_metrics SET data_policy = 'youtube_api_services'
 WHERE origin = 'api' AND discovery_id IN (SELECT id FROM discoveries WHERE data_policy = 'youtube_api_services');
-- Detach YouTube API rows from Radar Ticos' derived analyses.
DELETE FROM trend_evidence WHERE discovery_id IN (SELECT id FROM discoveries WHERE analysis_allowed = 0);
UPDATE discoveries SET trend_id = NULL WHERE analysis_allowed = 0;

CREATE INDEX ix_discoveries_policy_refresh ON discoveries(data_policy, api_refreshed_at);
CREATE INDEX ix_discoveries_analysis ON discoveries(analysis_allowed, trend_id);
CREATE INDEX ix_metrics_policy_observed ON discovery_metrics(data_policy, observed_at);

-- M1 — URLs imported without protocol become absolute https URLs ------------
UPDATE discoveries SET url = 'https://' || url
 WHERE url NOT LIKE 'http://%' AND url NOT LIKE 'https://%';

-- M2 — scan_runs rebuilt with persistent step state -------------------------
-- (SQLite cannot alter CHECK constraints in place; history is copied over.)
CREATE TABLE scan_runs_v2 (
  id                   TEXT PRIMARY KEY,
  trigger              TEXT NOT NULL CHECK (trigger IN ('cron', 'manual')),
  status               TEXT NOT NULL CHECK (status IN ('queued', 'running', 'success', 'partial', 'failed', 'no_sources', 'incomplete')),
  phase                TEXT NOT NULL DEFAULT 'done'
                       CHECK (phase IN ('retention', 'collect', 'group', 'trends', 'score', 'finalize', 'done')),
  -- 1 while queued/running, NULL otherwise: the UNIQUE index allows a single active run.
  active_slot          INTEGER CHECK (active_slot IS NULL OR active_slot = 1),
  cursor               TEXT,                       -- JSON: resumable position inside the current phase
  lease_owner          TEXT,                       -- id of the invocation executing a step
  lease_until          TEXT,                       -- step lease expiry (UTC); expired = resumable
  heartbeat_at         TEXT,                       -- last committed step (UTC)
  step_count           INTEGER NOT NULL DEFAULT 0,
  step_attempts        INTEGER NOT NULL DEFAULT 0, -- attempts of the current step (reset on commit)
  last_step_ms         INTEGER,                    -- wall-clock duration of the last step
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
  retention_deleted    INTEGER NOT NULL DEFAULT 0,
  source_results       TEXT,
  log                  TEXT,
  error                TEXT
);
INSERT INTO scan_runs_v2 (id, trigger, status, phase, active_slot, started_at, finished_at, sources_attempted, sources_succeeded,
                          sources_failed, discoveries_new, discoveries_updated, metrics_snapshots, trends_updated,
                          opportunities_scored, source_results, log, error)
SELECT id, trigger,
       CASE WHEN status = 'running' THEN 'incomplete' ELSE status END,
       'done', NULL, started_at, finished_at, sources_attempted, sources_succeeded, sources_failed, discoveries_new,
       discoveries_updated, metrics_snapshots, trends_updated, opportunities_scored, source_results, log, error
  FROM scan_runs;
DROP TABLE scan_runs;
ALTER TABLE scan_runs_v2 RENAME TO scan_runs;
CREATE INDEX ix_scan_runs_started ON scan_runs(started_at DESC);
CREATE UNIQUE INDEX ux_scan_runs_active ON scan_runs(active_slot);

-- The old settings-based scan lock is superseded by active_slot + step leases.
DELETE FROM settings WHERE key = 'scan_lock';

-- M3 — fixed-window rate limit counters -------------------------------------
CREATE TABLE rate_limits (
  key           TEXT NOT NULL,
  window_start  TEXT NOT NULL,
  count         INTEGER NOT NULL,
  expires_at    TEXT NOT NULL,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX ix_rate_limits_expires ON rate_limits(expires_at);
