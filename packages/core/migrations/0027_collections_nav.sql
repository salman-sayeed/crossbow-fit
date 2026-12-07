-- Collections (/collections/<slug>) and the header menu (nav_items).

CREATE TABLE collections (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  cover_desktop_key TEXT,
  cover_mobile_key TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'filter')),
  filter_section TEXT CHECK (filter_section IS NULL OR filter_section IN ('men', 'women', 'unisex', 'accessories')),
  -- Deleting the category leaves the collection with its section filter only.
  filter_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  starts_at TEXT,
  ends_at TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_mode TEXT NOT NULL DEFAULT 'manual' CHECK (sort_mode IN ('manual', 'newest', 'price_asc', 'price_desc')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);

-- Manual collections: the picked products in their order.
CREATE TABLE collection_products (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (collection_id, product_id)
) WITHOUT ROWID;
-- Deleting a product cascades here: without it every product delete scans the table.
CREATE INDEX collection_products_product ON collection_products (product_id);

-- Header menu (desktop) and drawer (mobile). A handful of rows, read whole on every store page.
CREATE TABLE nav_items (
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 16),
  link_type TEXT NOT NULL CHECK (link_type IN ('section', 'category', 'collection', 'page', 'custom')),
  -- section key, category id, collection id, page key or URL
  target TEXT NOT NULL,
  highlight TEXT NOT NULL DEFAULT 'none' CHECK (highlight IN ('none', 'red', 'badge_new', 'badge_sale')),
  show_desktop INTEGER NOT NULL DEFAULT 1 CHECK (show_desktop IN (0, 1)),
  show_mobile INTEGER NOT NULL DEFAULT 1 CHECK (show_mobile IN (0, 1)),
  starts_at TEXT,
  ends_at TEXT,
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);

INSERT INTO nav_items (label, link_type, target, position, created_at, updated_at) VALUES
  ('Men', 'section', 'men', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('Women', 'section', 'women', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('Unisex', 'section', 'unisex', 2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('Accessories', 'section', 'accessories', 3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
