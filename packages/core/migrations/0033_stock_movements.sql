-- Every stock change, written in the same batch as the change itself (db/stock.ts → stockChangeStatements).
CREATE TABLE stock_movements (
  id           INTEGER PRIMARY KEY,
  product_id   INTEGER NOT NULL,          -- no FK: history outlives nothing (deleteProduct removes these rows)
  variant_id   INTEGER NOT NULL,
  variant_sku  TEXT    NOT NULL,          -- as it was at the time
  change       INTEGER NOT NULL CHECK (change <> 0),
  reason       TEXT    NOT NULL CHECK (reason IN ('order_confirmed', 'order_cancelled', 'returned', 'manual_edit', 'restock', 'manual_order', 'correction')),
  ref          TEXT,                      -- order no for order reasons
  note         TEXT,
  by           INTEGER REFERENCES admins (id), -- NULL = system (courier webhook)
  at           TEXT    NOT NULL,
  stock_after  INTEGER NOT NULL
);
-- Product page "Stock history": newest first, keyset on id.
CREATE INDEX stock_movements_product ON stock_movements (product_id, id);

-- Low stock (dashboard card, products ?stock=low, daily push): a range on stock.
CREATE INDEX product_variants_stock ON product_variants (stock);
