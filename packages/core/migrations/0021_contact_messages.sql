-- Contact form on the store (/contact → POST /api/contact) and the admin Messages inbox.
-- Rows are deleted by the daily cleanup: done more than 30 days ago, or any older than 90 days.
CREATE TABLE contact_messages (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL,
  phone       TEXT    NOT NULL, -- normalized 01XXXXXXXXX
  topic       TEXT    NOT NULL CHECK (topic IN ('order', 'size', 'exchange', 'bulk', 'other')),
  message     TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'done')),
  created_at  TEXT    NOT NULL,
  done_by     INTEGER REFERENCES admins (id),
  done_at     TEXT
);

-- Inbox list per tab (newest first), the "new" count, and the cleanup by age.
CREATE INDEX contact_messages_status ON contact_messages (status, created_at);
-- Per-phone daily cap on new messages (anti-spam).
CREATE INDEX contact_messages_phone ON contact_messages (phone, created_at);
