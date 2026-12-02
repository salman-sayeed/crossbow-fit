-- Courier "phone check" results (the check itself is built later).
-- Kept 72 hours, then deleted by the daily cleanup job.
CREATE TABLE phone_checks (
  id          INTEGER PRIMARY KEY,
  phone       TEXT    NOT NULL,
  results     TEXT    NOT NULL DEFAULT '{}', -- JSON, one entry per courier
  combined    TEXT    NOT NULL DEFAULT '{}', -- JSON, merged summary
  checked_at  TEXT    NOT NULL
);
CREATE INDEX phone_checks_phone ON phone_checks (phone, checked_at); -- "latest check for this phone"
CREATE INDEX phone_checks_checked ON phone_checks (checked_at);      -- cleanup
