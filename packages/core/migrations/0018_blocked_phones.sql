-- Admin part 2, step 5: blocked phones get their own table (with a reason and who/when),
-- replacing settings.blockedPhones. Checkout does one lookup on the unique index.
CREATE TABLE blocked_phones (
  id          INTEGER PRIMARY KEY,
  phone       TEXT    NOT NULL UNIQUE, -- normalized 01XXXXXXXXX
  reason      TEXT    NOT NULL DEFAULT '',
  blocked_by  INTEGER REFERENCES admins (id),
  blocked_at  TEXT    NOT NULL
);

-- Carry over numbers already blocked in settings (the field is dropped from the settings schema).
INSERT OR IGNORE INTO blocked_phones (phone, reason, blocked_at)
SELECT value, '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM settings, json_each(settings.data, '$.blockedPhones')
WHERE settings.id = 1 AND json_valid(settings.data);
