-- Store search ("/api/search", "/search"): one row per word of a product name,
-- so "tee" finds "Classic Tee" with an index range instead of scanning products.
-- Written by createProduct/updateProduct in db/products.ts (same batch as the product).
-- Not FTS5: `wrangler d1 export` (pnpm backup) can't export virtual tables.
CREATE TABLE product_search_terms (
  term        TEXT    NOT NULL, -- lowercase word of products.name
  product_id  INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  PRIMARY KEY (term, product_id)
) WITHOUT ROWID;
CREATE INDEX product_search_terms_product ON product_search_terms (product_id); -- replace on update

-- Backfill existing products. Splits on spaces after turning common punctuation
-- into spaces (the app's own splitter is a little smarter; the next save of a
-- product rewrites its rows).
INSERT OR IGNORE INTO product_search_terms (term, product_id)
WITH RECURSIVE
  src (product_id, rest) AS (
    SELECT id, lower(trim(
      replace(replace(replace(replace(replace(replace(replace(replace(replace(name,
        '-', ' '), '/', ' '), ',', ' '), '.', ' '), '(', ' '), ')', ' '), '&', ' '), '''', ''), '+', ' ')
    )) || ' '
    FROM products
  ),
  split (product_id, term, rest) AS (
    SELECT product_id, '', rest FROM src
    UNION ALL
    SELECT product_id, substr(rest, 1, instr(rest, ' ') - 1), substr(rest, instr(rest, ' ') + 1)
    FROM split WHERE rest <> ''
  )
SELECT term, product_id FROM split WHERE term <> '';
