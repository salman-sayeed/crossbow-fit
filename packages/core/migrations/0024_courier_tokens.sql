-- OAuth tokens for couriers that need them (Pathao). Server-only: never sent to a browser, never logged.
-- One row per provider, read by primary key. Removed when the provider's keys change (token fails → re-issued).
CREATE TABLE courier_tokens (
  provider       TEXT PRIMARY KEY,
  access_token   TEXT NOT NULL,
  refresh_token  TEXT,
  expires_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
) WITHOUT ROWID;
