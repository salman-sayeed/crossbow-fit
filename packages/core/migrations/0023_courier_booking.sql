-- Courier booking through an API (Step 2). courier_name / courier_tracking_id stay the
-- display fields (manual entry still works); these columns are set only by an API booking.
ALTER TABLE orders ADD COLUMN courier_provider        TEXT;    -- 'carrybee' | 'steadfast' | 'pathao', NULL = manual / none
ALTER TABLE orders ADD COLUMN courier_consignment_id  TEXT;
ALTER TABLE orders ADD COLUMN courier_delivery_fee    INTEGER; -- whole taka, as the courier quoted it
ALTER TABLE orders ADD COLUMN courier_cod_fee         INTEGER;
ALTER TABLE orders ADD COLUMN courier_booked_at       TEXT;
ALTER TABLE orders ADD COLUMN courier_last_status     TEXT;    -- last courier event, e.g. 'order.picked'
ALTER TABLE orders ADD COLUMN courier_last_event_at   TEXT;    -- when we last heard from the courier (webhook or poll)
ALTER TABLE orders ADD COLUMN courier_synced_at       TEXT;    -- last fallback poll
ALTER TABLE orders ADD COLUMN courier_location        TEXT;    -- JSON {cityId, zoneId, areaId, label}: the admin's correction, reused on retry
ALTER TABLE orders ADD COLUMN courier_lock_at         TEXT;    -- a booking is in progress (stops a double click booking twice)

-- Webhook lookup by consignment, one booking per consignment.
CREATE UNIQUE INDEX orders_courier_consignment ON orders (courier_provider, courier_consignment_id) WHERE courier_consignment_id IS NOT NULL;
-- Fallback sync: shipped API bookings whose last courier news is old.
CREATE INDEX orders_courier_sync ON orders (status, courier_last_event_at) WHERE courier_consignment_id IS NOT NULL;

-- Every courier event (webhook or poll), short summary only (no customer data). The unique index makes webhooks idempotent.
CREATE TABLE courier_events (
  id              INTEGER PRIMARY KEY,
  order_id        INTEGER REFERENCES orders (id),          -- NULL = consignment we don't know
  provider        TEXT    NOT NULL,
  consignment_id  TEXT    NOT NULL,
  event           TEXT    NOT NULL,
  at              TEXT    NOT NULL,                         -- the courier's timestamp
  summary         TEXT,                                     -- e.g. "attempt 2: customer not home"
  received_at     TEXT    NOT NULL
);
CREATE UNIQUE INDEX courier_events_dedupe ON courier_events (provider, consignment_id, event, at);
CREATE INDEX courier_events_order ON courier_events (order_id, id);
CREATE INDEX courier_events_received ON courier_events (received_at); -- cleanup

-- Per-provider settings (Carrybee pickup store) and the default booking courier.
ALTER TABLE integration_status ADD COLUMN config     TEXT    NOT NULL DEFAULT '{}';
ALTER TABLE integration_status ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1));
