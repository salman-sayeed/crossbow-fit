-- Home page builder: one row per home page section, in display order.
-- Built-in rows (hero, category_row, new_arrivals, best_selling) exist once
-- each and can only be hidden; custom rows can be added (12 rows at most) and
-- deleted. The hero is always first (position 0). config = JSON validated by
-- zod per type (schema/homeSections.ts). Replaces settings.homeLayout.sections,
-- homeProducts, featuredDrop and brandStory (left in the settings JSON, unused).

CREATE TABLE home_sections (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('hero', 'category_row', 'new_arrivals', 'best_selling', 'product_section', 'banner_full', 'banner_split', 'text_band')),
  title TEXT,
  subtitle TEXT,
  config TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config)),
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  position INTEGER NOT NULL,
  starts_at TEXT,
  ends_at TEXT,
  is_builtin INTEGER NOT NULL CHECK (is_builtin = (type IN ('hero', 'category_row', 'new_arrivals', 'best_selling'))),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((type = 'hero') = (position = 0)),
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);

-- Each built-in once.
CREATE UNIQUE INDEX home_sections_builtin ON home_sections (type) WHERE is_builtin = 1;
-- The store reads the whole (tiny) table in this order.
CREATE INDEX home_sections_position ON home_sections (position);

CREATE TRIGGER home_sections_max BEFORE INSERT ON home_sections
WHEN (SELECT COUNT(*) FROM home_sections) >= 12
BEGIN
  SELECT RAISE(ABORT, 'home_sections_max');
END;

CREATE TRIGGER home_sections_builtin_delete BEFORE DELETE ON home_sections
WHEN OLD.is_builtin = 1
BEGIN
  SELECT RAISE(ABORT, 'home_sections_builtin');
END;

CREATE TRIGGER home_sections_type_fixed BEFORE UPDATE OF type, is_builtin ON home_sections
WHEN NEW.type <> OLD.type OR NEW.is_builtin <> OLD.is_builtin
BEGIN
  SELECT RAISE(ABORT, 'home_sections_type_fixed');
END;

-- Carry over the saved homepage settings (order, show/hide, titles, banner,
-- brand story). No settings row or no homeLayout = the default order.
WITH
  d AS (SELECT COALESCE((SELECT data FROM settings WHERE id = 1), '{}') AS data),
  list AS (
    SELECT CAST(j.key AS INTEGER) AS pos,
           json_extract(j.value, '$.id') AS sid,
           COALESCE(json_extract(j.value, '$.visible'), 1) AS vis,
           COALESCE(json_extract(d.data, '$.homeProducts.' || json_extract(j.value, '$.id') || '.maxItems'), 10) AS m,
           d.data AS data
    FROM d, json_each(COALESCE(
      json_extract(d.data, '$.homeLayout.sections'),
      '[{"id":"hero","visible":true},{"id":"categories","visible":true},{"id":"newArrivals","visible":true},{"id":"featuredDrop","visible":true},{"id":"bestSelling","visible":true},{"id":"onSale","visible":true},{"id":"brandStory","visible":true}]'
    )) AS j
  ),
  rows AS (
    SELECT
      CASE sid WHEN 'hero' THEN 'hero' WHEN 'categories' THEN 'category_row' WHEN 'newArrivals' THEN 'new_arrivals'
               WHEN 'bestSelling' THEN 'best_selling' WHEN 'onSale' THEN 'product_section' WHEN 'featuredDrop' THEN 'banner_full'
               WHEN 'brandStory' THEN 'text_band' END AS type,
      CASE sid
        WHEN 'categories' THEN 'Shop by category'
        WHEN 'newArrivals' THEN COALESCE(json_extract(data, '$.homeProducts.newArrivals.title'), 'New arrivals')
        WHEN 'bestSelling' THEN COALESCE(json_extract(data, '$.homeProducts.bestSelling.title'), 'Best selling')
        WHEN 'onSale' THEN COALESCE(json_extract(data, '$.homeProducts.onSale.title'), 'On sale')
        WHEN 'featuredDrop' THEN json_extract(data, '$.featuredDrop.title')
        WHEN 'brandStory' THEN COALESCE(json_extract(data, '$.brandStory.title'), 'Made for the street. Sharp enough for the room.')
      END AS title,
      CASE sid
        WHEN 'newArrivals' THEN COALESCE(json_extract(data, '$.homeProducts.newArrivals.subtitle'), 'Fresh from the latest drop.')
        WHEN 'bestSelling' THEN COALESCE(json_extract(data, '$.homeProducts.bestSelling.subtitle'), 'What everyone''s wearing right now.')
        WHEN 'onSale' THEN COALESCE(json_extract(data, '$.homeProducts.onSale.subtitle'), 'Good pieces, better prices.')
      END AS subtitle,
      CASE
        WHEN sid = 'categories' THEN json_object('carousel', json('true'))
        WHEN sid IN ('newArrivals', 'bestSelling', 'onSale') THEN json_patch(
          json_object(
            'desktopRows', MAX(1, MIN(3, (m + 4) / 5)),
            'phoneRows', MAX(1, MIN(4, (MIN(m, 6) + 1) / 2)),
            'viewAll', json('true')
          ),
          CASE WHEN sid = 'onSale' THEN json_object('source', 'on_sale', 'sort', 'discount') ELSE '{}' END
        )
        WHEN sid = 'featuredDrop' THEN json_object(
          'desktopImageKey', json_extract(data, '$.featuredDrop.desktopImageKey'),
          'mobileImageKey', COALESCE(json_extract(data, '$.featuredDrop.mobileImageKey'), ''),
          'eyebrow', COALESCE(json_extract(data, '$.featuredDrop.eyebrow'), ''),
          'line', COALESCE(json_extract(data, '$.featuredDrop.subtitle'), ''),
          'buttonText', COALESCE(json_extract(data, '$.featuredDrop.buttonText'), 'Shop now'),
          'link', json_object('type', 'custom', 'target', json_extract(data, '$.featuredDrop.link')),
          'textPosition', COALESCE(json_extract(data, '$.featuredDrop.textPosition'), 'left'),
          'textColor', COALESCE(json_extract(data, '$.featuredDrop.textColor'), 'light')
        )
        WHEN sid = 'brandStory' THEN json_object(
          'line', COALESCE(json_extract(data, '$.brandStory.line'), 'Old-school style for a new generation, made in Bangladesh.'),
          'buttonText', COALESCE(json_extract(data, '$.brandStory.buttonText'), 'Our story'),
          'link', json_object('type', 'page', 'target', 'about'),
          'tone', 'dark'
        )
        ELSE '{}'
      END AS config,
      vis,
      CASE WHEN sid = 'hero' THEN 0 ELSE pos + 1 END AS position,
      CASE WHEN sid = 'featuredDrop' THEN json_extract(data, '$.featuredDrop.startsAt') END AS starts_at,
      CASE WHEN sid = 'featuredDrop' THEN json_extract(data, '$.featuredDrop.endsAt') END AS ends_at
    FROM list
    -- An unfinished banner (no image or link) is not carried over.
    WHERE sid <> 'featuredDrop'
       OR (COALESCE(json_extract(data, '$.featuredDrop.desktopImageKey'), '') <> ''
           AND COALESCE(json_extract(data, '$.featuredDrop.link'), '') <> ''
           AND COALESCE(json_extract(data, '$.featuredDrop.title'), '') <> '')
  )
INSERT INTO home_sections (type, title, subtitle, config, visible, position, starts_at, ends_at, is_builtin, created_at, updated_at)
SELECT type, title, subtitle, config, vis, position, NULLIF(starts_at, ''), NULLIF(ends_at, ''),
       type IN ('hero', 'category_row', 'new_arrivals', 'best_selling'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM rows WHERE type IS NOT NULL
ORDER BY position;

-- Any built-in missing from an old saved list: added at the end, shown.
INSERT OR IGNORE INTO home_sections (type, title, subtitle, config, visible, position, is_builtin, created_at, updated_at)
SELECT t.type, t.title, t.subtitle, t.config, 1, CASE WHEN t.type = 'hero' THEN 0 ELSE t.n + 1 + COALESCE((SELECT MAX(position) FROM home_sections), 0) END, 1,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (
  SELECT 'hero' AS type, NULL AS title, NULL AS subtitle, '{}' AS config, 0 AS n
  UNION ALL SELECT 'category_row', 'Shop by category', NULL, '{"carousel":true}', 1
  UNION ALL SELECT 'new_arrivals', 'New arrivals', 'Fresh from the latest drop.', '{"desktopRows":2,"phoneRows":3,"viewAll":true}', 2
  UNION ALL SELECT 'best_selling', 'Best selling', 'What everyone''s wearing right now.', '{"desktopRows":2,"phoneRows":3,"viewAll":true}', 3
) AS t
WHERE NOT EXISTS (SELECT 1 FROM home_sections h WHERE h.type = t.type);
