-- Phone search in admin looks at customer_phone AND customer_alt_phone.
-- Index the alt phone too (partial: only rows that have one, so no extra
-- writes for most orders). The query uses two indexed lookups joined with
-- UNION instead of an OR, which would scan the whole table.
CREATE INDEX orders_customer_alt_phone ON orders (customer_alt_phone) WHERE customer_alt_phone IS NOT NULL;
