-- Checkout v1: three delivery zones, coupons, idempotent order creation.
--
-- 1. coupons table
-- 2. orders rebuilt (SQLite can't change a CHECK in place):
--    - address_zone allows 'dhaka_suburb'
--    - address_area becomes optional (checkout no longer asks for it; old orders keep theirs)
--    - new: address_postal_code, coupon_code, idempotency_key (unique)
-- 3. settings: deliveryCharge {insideDhaka, outsideDhaka} → deliveryZones [{id, label, charge}]

-- ---------------------------------------------------------------------------
-- 1. Coupons
-- ---------------------------------------------------------------------------
CREATE TABLE coupons (
  id            INTEGER PRIMARY KEY,
  code          TEXT    NOT NULL UNIQUE CHECK (code = upper(code) AND length(code) BETWEEN 3 AND 30),
  type          TEXT    NOT NULL CHECK (type IN ('percent', 'fixed')),
  value         INTEGER NOT NULL CHECK (value > 0 AND (type = 'fixed' OR value <= 100)),
  min_subtotal  INTEGER NOT NULL DEFAULT 0 CHECK (min_subtotal >= 0),
  max_discount  INTEGER CHECK (max_discount IS NULL OR (max_discount > 0 AND type = 'percent')),
  starts_at     TEXT, -- NULL = no start date
  ends_at       TEXT, -- NULL = never ends
  usage_limit   INTEGER CHECK (usage_limit IS NULL OR usage_limit > 0),
  used_count    INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at    TEXT    NOT NULL,
  -- Placing an order adds 1 to used_count in the same batch as the order insert.
  -- Over the limit, this CHECK fails the whole batch (like stock >= 0).
  CONSTRAINT coupon_usage_limit CHECK (usage_limit IS NULL OR used_count <= usage_limit)
);
-- code is UNIQUE, so lookups by code use its automatic index. No other indexes:
-- the table is tiny and only ever read by code.

-- ---------------------------------------------------------------------------
-- 2. Orders, rebuilt
-- ---------------------------------------------------------------------------
-- order_items, order_status_history and order_call_notes reference orders(id).
-- Order matters: copy the rows aside, drop orders, create the NEW table under
-- the name "orders", then copy the rows back with the same ids. SQLite counts
-- the deferred FK problems the drop causes and only counts them off again
-- when rows are inserted into a table called "orders" (renaming a new table
-- into place does not, and the migration fails at commit).
PRAGMA defer_foreign_keys = true;

CREATE TABLE orders_old AS SELECT * FROM orders;
DROP TABLE orders;

CREATE TABLE orders (
  id                     INTEGER PRIMARY KEY,
  order_no               TEXT    NOT NULL UNIQUE,
  idempotency_key        TEXT    UNIQUE, -- from the checkout page; NULL for older orders
  customer_name          TEXT    NOT NULL,
  customer_phone         TEXT    NOT NULL,
  customer_alt_phone     TEXT,
  customer_email         TEXT,
  address_zone           TEXT    NOT NULL CHECK (address_zone IN ('inside_dhaka', 'dhaka_suburb', 'outside_dhaka')),
  address_district       TEXT    NOT NULL,
  address_area           TEXT,
  address_full           TEXT    NOT NULL,
  address_postal_code    TEXT,
  address_note           TEXT,
  subtotal               INTEGER NOT NULL CHECK (subtotal >= 0),
  delivery_charge        INTEGER NOT NULL CHECK (delivery_charge >= 0),
  discount               INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0 AND discount <= subtotal),
  coupon_code            TEXT,
  total                  INTEGER NOT NULL CHECK (total >= 0),
  currency               TEXT    NOT NULL DEFAULT 'BDT',
  payment_method         TEXT    NOT NULL CHECK (payment_method IN ('cod', 'bkash', 'nagad')),
  payment_status         TEXT    NOT NULL CHECK (payment_status IN ('unpaid', 'pending_verification', 'verified', 'rejected', 'refunded')),
  payment_sender_number  TEXT,
  payment_trx_id         TEXT    UNIQUE, -- NULLs don't clash, so this is "unique sparse"
  payment_amount_paid    INTEGER NOT NULL DEFAULT 0 CHECK (payment_amount_paid >= 0),
  payment_verified_by    INTEGER REFERENCES admins (id),
  payment_verified_at    TEXT,
  -- Always calculated by the database. Nobody can type it in.
  payment_cod_amount     INTEGER GENERATED ALWAYS AS (total - payment_amount_paid) STORED,
  payment_cod_collected      INTEGER NOT NULL DEFAULT 0 CHECK (payment_cod_collected IN (0, 1)),
  payment_cod_collected_at   TEXT,
  payment_cod_collected_by   INTEGER REFERENCES admins (id),
  payment_courier_charge     INTEGER CHECK (payment_courier_charge >= 0),
  status                 TEXT    NOT NULL DEFAULT 'placed' CHECK (status IN ('placed', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'unreachable', 'returned')),
  courier_name           TEXT,
  courier_tracking_id    TEXT,
  flags                  TEXT    NOT NULL DEFAULT '[]', -- JSON string[]
  created_at             TEXT    NOT NULL,
  updated_at             TEXT    NOT NULL,
  CHECK (payment_amount_paid <= total)
);

INSERT INTO orders (
  id, order_no, customer_name, customer_phone, customer_alt_phone, customer_email,
  address_zone, address_district, address_area, address_full, address_note,
  subtotal, delivery_charge, discount, total, currency,
  payment_method, payment_status, payment_sender_number, payment_trx_id, payment_amount_paid,
  payment_verified_by, payment_verified_at,
  payment_cod_collected, payment_cod_collected_at, payment_cod_collected_by, payment_courier_charge,
  status, courier_name, courier_tracking_id, flags, created_at, updated_at
)
SELECT
  id, order_no, customer_name, customer_phone, customer_alt_phone, customer_email,
  address_zone, address_district, address_area, address_full, address_note,
  subtotal, delivery_charge, discount, total, currency,
  payment_method, payment_status, payment_sender_number, payment_trx_id, payment_amount_paid,
  payment_verified_by, payment_verified_at,
  payment_cod_collected, payment_cod_collected_at, payment_cod_collected_by, payment_courier_charge,
  status, courier_name, courier_tracking_id, flags, created_at, updated_at
FROM orders_old;

DROP TABLE orders_old;

-- The same indexes as before (0001, 0003).
CREATE INDEX orders_customer_phone ON orders (customer_phone);
CREATE INDEX orders_status_created ON orders (status, created_at);
CREATE INDEX orders_created ON orders (created_at);
CREATE INDEX orders_customer_alt_phone ON orders (customer_alt_phone) WHERE customer_alt_phone IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Settings: delivery zones (keeps the charges already saved)
-- ---------------------------------------------------------------------------
UPDATE settings
SET data = json_set(
  json_remove(data, '$.deliveryCharge'),
  '$.deliveryZones',
  json_array(
    json_object('id', 'inside_dhaka', 'label', 'Inside Dhaka city',
                'charge', coalesce(json_extract(data, '$.deliveryCharge.insideDhaka'), 70)),
    json_object('id', 'dhaka_suburb', 'label', 'Dhaka sub-area (Savar, Keraniganj, Gazipur, Narayanganj…)',
                'charge', 100),
    json_object('id', 'outside_dhaka', 'label', 'Outside Dhaka',
                'charge', coalesce(json_extract(data, '$.deliveryCharge.outsideDhaka'), 130))
  )
)
WHERE id = 1 AND json_extract(data, '$.deliveryZones') IS NULL;
