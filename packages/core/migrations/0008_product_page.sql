-- Product page: colour siblings and fabric & care.
--
-- Colours are SEPARATE products. Products that share a group_key (e.g.
-- "retro-polo") are colour siblings; the product page links between them with
-- swatches (color_name + color_hex).

ALTER TABLE products ADD COLUMN group_key TEXT CHECK (group_key IS NULL OR length(group_key) BETWEEN 1 AND 60);
ALTER TABLE products ADD COLUMN color_name TEXT CHECK (color_name IS NULL OR length(color_name) BETWEEN 1 AND 30);
ALTER TABLE products ADD COLUMN color_hex TEXT
  -- #RRGGBB (D1 rejects long GLOB patterns, so: '#' then no non-hex character).
  CHECK (color_hex IS NULL OR (length(color_hex) = 7 AND substr(color_hex, 1, 1) = '#'
    AND substr(color_hex, 2) NOT GLOB '*[^0-9A-Fa-f]*'));
ALTER TABLE products ADD COLUMN fabric_care TEXT NOT NULL DEFAULT '';

-- Siblings of a product (getProductPage). Partial: most products have no group,
-- and those rows cost no index writes.
CREATE INDEX products_group_key ON products (group_key) WHERE group_key IS NOT NULL;
