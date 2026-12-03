-- Category listings (/men, /women/t-shirts, ...) and size charts.

-- One chart (e.g. "Drop shoulder tee") can be attached to many products.
CREATE TABLE size_charts (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL,
  image_key   TEXT,          -- R2 key (R2 comes later)
  note        TEXT,          -- e.g. "Model is 5'10, wears L"
  rows_json   TEXT,          -- JSON {columns: string[], rows: string[][]}, validated with zod
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);

-- Deleting a chart detaches it from its products.
ALTER TABLE products ADD COLUMN size_chart_id INTEGER REFERENCES size_charts (id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN is_hot INTEGER NOT NULL DEFAULT 0 CHECK (is_hot IN (0, 1));
-- += qty when an order becomes confirmed, -= qty when it gives its stock back
-- (updateOrderStatus, same batch as the stock change).
ALTER TABLE products ADD COLUMN sold_count INTEGER NOT NULL DEFAULT 0 CHECK (sold_count >= 0);
-- 1 if any variant has stock > 0. Kept by the triggers below, never written by
-- the app. Listings filter and sort on it ("sold out last"); without it every
-- listing would read every variant of every product it considers.
ALTER TABLE products ADD COLUMN in_stock INTEGER NOT NULL DEFAULT 0 CHECK (in_stock IN (0, 1));

UPDATE products SET in_stock = EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = products.id AND v.stock > 0);

-- The "AND in_stock <> ..." means a product row is only written when the flag flips.
CREATE TRIGGER product_variants_in_stock_insert AFTER INSERT ON product_variants
BEGIN
  UPDATE products SET in_stock = 1 WHERE id = NEW.product_id AND NEW.stock > 0 AND in_stock = 0;
END;

CREATE TRIGGER product_variants_in_stock_update AFTER UPDATE OF stock ON product_variants
WHEN (OLD.stock > 0) <> (NEW.stock > 0)
BEGIN
  UPDATE products
  SET in_stock = EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = NEW.product_id AND v.stock > 0)
  WHERE id = NEW.product_id
    AND in_stock <> EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = NEW.product_id AND v.stock > 0);
END;

CREATE TRIGGER product_variants_in_stock_delete AFTER DELETE ON product_variants
WHEN OLD.stock > 0
BEGIN
  UPDATE products
  SET in_stock = EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = OLD.product_id AND v.stock > 0)
  WHERE id = OLD.product_id
    AND in_stock <> EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = OLD.product_id AND v.stock > 0);
END;

-- Listing indexes (listProducts in db/products.ts).
-- Filter by audience/category, price range and "price" sorts.
DROP INDEX products_listing;
CREATE INDEX products_listing ON products (status, audience, category_id, price);
-- "Newest" and "Popular" sorts. in_stock comes first because listings put sold-out
-- products last (ORDER BY in_stock DESC, created_at DESC can walk this index backwards).
CREATE INDEX products_status_created ON products (status, in_stock, created_at);
CREATE INDEX products_status_sold ON products (status, in_stock, sold_count);
-- ON DELETE SET NULL above, and "products using this chart".
CREATE INDEX products_size_chart ON products (size_chart_id);
