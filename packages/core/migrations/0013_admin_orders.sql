-- Admin orders list: filters and search need an index each (D1 rows-read limit).
-- Dashboard "Payments to verify" + payment status filter.
CREATE INDEX orders_payment_status_created ON orders (payment_status, created_at);
-- Payment method filter.
CREATE INDEX orders_payment_method_created ON orders (payment_method, created_at);
-- Name search is a prefix match (LIKE 'abc%'), which SQLite answers from a NOCASE index.
CREATE INDEX orders_customer_name ON orders (customer_name COLLATE NOCASE);
