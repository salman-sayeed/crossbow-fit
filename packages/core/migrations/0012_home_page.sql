-- Home page (/): hero carousel slides and the "Shop by category" row.
-- Hero interval and side image live in the settings document (heroInterval, heroSide).

CREATE TABLE hero_slides (
  id                INTEGER PRIMARY KEY,
  -- Image keys (R2 later; /images/<key> now). Desktop is wide, mobile is 4:5.
  desktop_image_key TEXT    NOT NULL CHECK (length(desktop_image_key) BETWEEN 1 AND 300),
  mobile_image_key  TEXT    NOT NULL CHECK (length(mobile_image_key) BETWEEN 1 AND 300),
  link              TEXT    NOT NULL CHECK (length(link) BETWEEN 1 AND 300), -- "/men" or https://…
  alt               TEXT    NOT NULL CHECK (length(alt) BETWEEN 1 AND 200),
  sort_order        INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  active            INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  starts_at         TEXT,  -- NULL = shown now
  ends_at           TEXT,  -- NULL = no end
  created_at        TEXT    NOT NULL,
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);
-- Home page: WHERE active = 1 ORDER BY sort_order.
CREATE INDEX hero_slides_active ON hero_slides (active, sort_order);

-- At most 5 active slides (the code checks first and gives a friendly message;
-- this makes sure nothing gets past it). The table is tiny, so the count is cheap.
CREATE TRIGGER hero_slides_max_active_insert BEFORE INSERT ON hero_slides
WHEN NEW.active = 1 AND (SELECT COUNT(*) FROM hero_slides WHERE active = 1) >= 5
BEGIN
  SELECT RAISE(ABORT, 'hero_slides_max_active');
END;

CREATE TRIGGER hero_slides_max_active_update BEFORE UPDATE OF active ON hero_slides
WHEN NEW.active = 1 AND OLD.active = 0 AND (SELECT COUNT(*) FROM hero_slides WHERE active = 1) >= 5
BEGIN
  SELECT RAISE(ABORT, 'hero_slides_max_active');
END;

-- "Shop by category" on the home page: which categories, in which order.
ALTER TABLE categories ADD COLUMN show_on_home INTEGER NOT NULL DEFAULT 0 CHECK (show_on_home IN (0, 1));
ALTER TABLE categories ADD COLUMN home_sort_order INTEGER NOT NULL DEFAULT 0 CHECK (home_sort_order >= 0);
CREATE INDEX categories_home ON categories (home_sort_order) WHERE show_on_home = 1;

-- Hot products fill "Best selling" when few products have sales yet.
-- Query with exactly: status = 'active' AND is_hot = 1 AND in_stock = 1.
CREATE INDEX products_hot ON products (created_at) WHERE status = 'active' AND is_hot = 1 AND in_stock = 1;
