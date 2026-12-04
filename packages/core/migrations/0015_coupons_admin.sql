-- Admin part 2, step 1: coupons page + append-only activity log.

-- Orders that used a coupon (coupon page). Partial: most orders have none.
CREATE INDEX orders_coupon_created ON orders (coupon_code, created_at) WHERE coupon_code IS NOT NULL;

-- Nobody edits or deletes activity logs. The only delete allowed is the daily
-- cleanup job removing rows older than ~1 year (ACTIVITY_LOG_RETENTION_DAYS = 365).
CREATE TRIGGER activity_logs_no_update BEFORE UPDATE ON activity_logs
BEGIN
  SELECT RAISE(ABORT, 'activity_logs are append-only');
END;

CREATE TRIGGER activity_logs_no_delete BEFORE DELETE ON activity_logs
WHEN OLD.at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-360 days')
BEGIN
  SELECT RAISE(ABORT, 'activity_logs are append-only');
END;
