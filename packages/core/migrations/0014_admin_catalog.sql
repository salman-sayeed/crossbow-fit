-- Admin catalog (products form, variants).
-- Optional SEO fields; empty = defaults from the product name/description.
ALTER TABLE products ADD COLUMN meta_title TEXT CHECK (meta_title IS NULL OR length(meta_title) <= 70);
ALTER TABLE products ADD COLUMN meta_description TEXT CHECK (meta_description IS NULL OR length(meta_description) <= 170);
-- "Is this variant in any order?" before deleting a removed variant (order_items has RESTRICT on it).
CREATE INDEX order_items_variant ON order_items (variant_id);
