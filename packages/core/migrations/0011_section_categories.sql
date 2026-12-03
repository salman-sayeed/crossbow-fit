-- Landing pages /men, /women, /unisex, /accessories: big category cards.
-- Each section has its own list of categories, in its own order, each with an
-- optional card image. Admins edit the whole list at once (setSectionCards).
-- "accessories" is a section, not an audience: its cards can be any categories
-- (e.g. Caps, Bags), and its listing shows only those categories.

CREATE TABLE section_categories (
  section      TEXT    NOT NULL CHECK (section IN ('men', 'women', 'unisex', 'accessories')),
  category_id  INTEGER NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  sort_order   INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  image_key    TEXT    CHECK (image_key IS NULL OR length(image_key) BETWEEN 1 AND 300), -- NULL = newest product photo
  created_at   TEXT    NOT NULL,
  updated_at   TEXT    NOT NULL,
  -- Landing page: WHERE section = ? (PK prefix); listing scope: section + category_id.
  PRIMARY KEY (section, category_id)
) WITHOUT ROWID;

-- Start every audience with the categories it already has products in
-- (Accessories left out: it has its own section), in category order, so the
-- landing pages aren't empty after deploying. Admins change it from there.
INSERT INTO section_categories (section, category_id, sort_order, created_at, updated_at)
WITH sections (section) AS (VALUES ('men'), ('women'), ('unisex'))
SELECT s.section, c.id, c.sort_order, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM sections s JOIN categories c
WHERE c.active = 1 AND c.slug <> 'accessories'
  AND EXISTS (
    SELECT 1 FROM products p
    WHERE p.status = 'active' AND p.category_id = c.id
      AND (p.audience = s.section OR (s.section <> 'unisex' AND p.audience = 'unisex'))
  );

INSERT INTO section_categories (section, category_id, sort_order, created_at, updated_at)
SELECT 'accessories', id, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM categories WHERE slug = 'accessories';
