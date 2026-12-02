-- Crossbow Fit: initial schema (Cloudflare D1 / SQLite).
-- Money: whole taka INTEGER + currency TEXT. Timestamps: ISO-8601 UTC TEXT.
-- Lists that were arrays in the Mongo design are child tables when we query or
-- update them per row (variants, order items, history, notes) and JSON when they
-- are only read as a whole (product images, order flags, mod permissions).
-- D1 enforces foreign keys.

CREATE TABLE categories (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL,
  slug        TEXT    NOT NULL UNIQUE,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);

CREATE TABLE products (
  id                INTEGER PRIMARY KEY,
  slug              TEXT    NOT NULL UNIQUE,
  name              TEXT    NOT NULL,
  description       TEXT    NOT NULL DEFAULT '',
  audience          TEXT    NOT NULL CHECK (audience IN ('men', 'women', 'unisex')),
  category_id       INTEGER NOT NULL REFERENCES categories (id),
  price             INTEGER NOT NULL CHECK (price >= 0),
  compare_at_price  INTEGER CHECK (compare_at_price >= 0),
  currency          TEXT    NOT NULL DEFAULT 'BDT',
  images            TEXT    NOT NULL DEFAULT '[]', -- JSON [{key, alt}]
  status            TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  featured          INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0, 1)),
  created_at        TEXT    NOT NULL,
  updated_at        TEXT    NOT NULL
);
CREATE INDEX products_listing ON products (status, audience, category_id);

CREATE TABLE product_variants (
  id          INTEGER PRIMARY KEY,
  product_id  INTEGER NOT NULL REFERENCES products (id),
  sku         TEXT    NOT NULL UNIQUE,
  size        TEXT    NOT NULL DEFAULT '',
  color       TEXT    NOT NULL DEFAULT '',
  -- The CHECK is what makes the stock reduce safe: an update that would go
  -- below zero fails, and the whole confirm batch rolls back.
  stock       INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0)
);
CREATE INDEX product_variants_product ON product_variants (product_id);

CREATE TABLE orders (
  id                     INTEGER PRIMARY KEY,
  order_no               TEXT    NOT NULL UNIQUE,
  customer_name          TEXT    NOT NULL,
  customer_phone         TEXT    NOT NULL,
  customer_alt_phone     TEXT,
  customer_email         TEXT,
  address_zone           TEXT    NOT NULL CHECK (address_zone IN ('inside_dhaka', 'outside_dhaka')),
  address_district       TEXT    NOT NULL,
  address_area           TEXT    NOT NULL,
  address_full           TEXT    NOT NULL,
  address_note           TEXT,
  subtotal               INTEGER NOT NULL CHECK (subtotal >= 0),
  delivery_charge        INTEGER NOT NULL CHECK (delivery_charge >= 0),
  discount               INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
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
CREATE INDEX orders_customer_phone ON orders (customer_phone);
CREATE INDEX orders_status_created ON orders (status, created_at);
CREATE INDEX orders_created ON orders (created_at);

-- Snapshot of what was bought, at the price paid.
CREATE TABLE order_items (
  id          INTEGER PRIMARY KEY,
  order_id    INTEGER NOT NULL REFERENCES orders (id),
  product_id  INTEGER NOT NULL REFERENCES products (id),
  -- RESTRICT: a variant that appears in an order can't be deleted
  -- (set its stock to 0 instead), so confirming always finds it.
  variant_id  INTEGER NOT NULL REFERENCES product_variants (id) ON DELETE RESTRICT,
  sku         TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  size        TEXT    NOT NULL DEFAULT '',
  color       TEXT    NOT NULL DEFAULT '',
  image       TEXT,
  unit_price  INTEGER NOT NULL CHECK (unit_price >= 0),
  qty         INTEGER NOT NULL CHECK (qty >= 1)
);
CREATE INDEX order_items_order ON order_items (order_id);

CREATE TABLE order_status_history (
  id        INTEGER PRIMARY KEY,
  order_id  INTEGER NOT NULL REFERENCES orders (id),
  status    TEXT    NOT NULL,
  at        TEXT    NOT NULL,
  by        INTEGER REFERENCES admins (id) -- NULL = customer / system
);
CREATE INDEX order_status_history_order ON order_status_history (order_id);

CREATE TABLE order_call_notes (
  id        INTEGER PRIMARY KEY,
  order_id  INTEGER NOT NULL REFERENCES orders (id),
  text      TEXT    NOT NULL,
  at        TEXT    NOT NULL,
  by        INTEGER NOT NULL REFERENCES admins (id)
);
CREATE INDEX order_call_notes_order ON order_call_notes (order_id);

CREATE TABLE admins (
  id             INTEGER PRIMARY KEY,
  name           TEXT    NOT NULL,
  email          TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash  TEXT    NOT NULL,
  role           TEXT    NOT NULL CHECK (role IN ('sysadmin', 'admin', 'mod')),
  permissions    TEXT    NOT NULL DEFAULT '[]', -- JSON string[], mods only
  active         INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  last_login_at  TEXT,
  created_at     TEXT    NOT NULL
);
-- Exactly one sysadmin, enforced by the database.
CREATE UNIQUE INDEX admins_one_sysadmin ON admins (role) WHERE role = 'sysadmin';

-- id = SHA-256 of the cookie token, so a leaked table can't be used to log in.
CREATE TABLE sessions (
  id          TEXT    PRIMARY KEY,
  admin_id    INTEGER NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
  expires_at  TEXT    NOT NULL,
  created_at  TEXT    NOT NULL
);
CREATE INDEX sessions_admin ON sessions (admin_id);
CREATE INDEX sessions_expires ON sessions (expires_at); -- cleanup job ("TTL")

CREATE TABLE activity_logs (
  id        INTEGER PRIMARY KEY,
  admin_id  INTEGER REFERENCES admins (id),
  action    TEXT    NOT NULL,
  target    TEXT    NOT NULL,
  before    TEXT, -- JSON
  after     TEXT, -- JSON
  at        TEXT    NOT NULL
);
CREATE INDEX activity_logs_at ON activity_logs (at); -- cleanup job (~1 year)
CREATE INDEX activity_logs_admin ON activity_logs (admin_id, at);

-- Single settings document, stored as JSON and validated with zod in code.
CREATE TABLE settings (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  data        TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);
