-- Customer cancellation requests from the tracking page.
--
-- cancel_request is a JSON object or NULL:
--   { "requestedAt": ISO, "reason"?: text, "note"?: text, "state": "pending" | "resolved",
--     "resolvedBy"?: admin id, "resolvedAt"?: ISO }
-- A request never changes the order status: staff call the customer and, if
-- needed, cancel with the normal status update (which restores stock).

ALTER TABLE orders ADD COLUMN cancel_request TEXT
  CHECK (cancel_request IS NULL OR (json_valid(cancel_request) AND json_extract(cancel_request, '$.state') IN ('pending', 'resolved')));

-- Admin "Cancel requested" filter, newest first. Partial: only rows with a
-- pending request are in it, so it costs nothing for every other order.
-- Queries must use this exact WHERE expression for SQLite to pick the index.
CREATE INDEX orders_cancel_pending ON orders (created_at)
  WHERE json_extract(cancel_request, '$.state') = 'pending';
