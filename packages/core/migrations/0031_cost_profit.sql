-- Cost price + order profit (finance.view: sysadmin + admins only).
-- NULL = cost not known yet.
ALTER TABLE products ADD COLUMN cost_price INTEGER CHECK (cost_price >= 0);
-- Optional per-size override; NULL = use the product's cost_price.
ALTER TABLE product_variants ADD COLUMN cost_price INTEGER CHECK (cost_price >= 0);

-- Snapshot of the line's cost when the order is confirmed (stock taken), so a later
-- cost change never rewrites history. cost_estimated = 1: filled in afterwards from the
-- cost price of that time (orders confirmed before costs were entered).
ALTER TABLE order_items ADD COLUMN unit_cost INTEGER CHECK (unit_cost >= 0);
ALTER TABLE order_items ADD COLUMN cost_estimated INTEGER NOT NULL DEFAULT 0 CHECK (cost_estimated IN (0, 1));

-- Courier fees already live on orders (courier_delivery_fee, courier_cod_fee from 0023):
-- filled by the courier booking, editable on the order page (finance.view).
