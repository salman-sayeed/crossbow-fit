-- Web Push for the admin app (Notifications page). One row per device (browser push subscription).
-- endpoint is the push service URL for that device; p256dh/auth are its public key and secret (base64url).
-- Rows are deleted on 404/410 from the push service or after 5 failures in a row (core/src/push/notify.ts).
CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device_label TEXT,
  created_at TEXT NOT NULL,
  last_success_at TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0)
);
CREATE INDEX push_subscriptions_admin ON push_subscriptions (admin_id);

-- Which notification types each admin wants (JSON {type: boolean}); no row = defaults (all on).
CREATE TABLE notification_prefs (
  admin_id INTEGER PRIMARY KEY REFERENCES admins (id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
