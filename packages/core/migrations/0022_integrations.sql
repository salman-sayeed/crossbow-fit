-- Courier integrations: per-provider on/off switch and circuit breaker.
-- One row per provider (written on first use). Code: db/integrations.ts.
CREATE TABLE integration_status (
  provider        TEXT    PRIMARY KEY,                 -- 'steadfast' | 'carrybee' | 'pathao'
  enabled         INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  fail_count      INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0), -- consecutive failures
  disabled_until  TEXT,                                -- breaker open until (ISO), NULL = closed
  last_error      TEXT,                                -- short reason, never secrets or payloads
  last_error_at   TEXT,
  last_ok_at      TEXT,
  updated_at      TEXT    NOT NULL
) WITHOUT ROWID;
