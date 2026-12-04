-- Optional image for a category on the home page "Shop by category" row.
-- Image priority (db/categoryImage.ts): this key, then the first section card
-- image (men, women, unisex, accessories), then the newest product photo.
ALTER TABLE categories ADD COLUMN home_image_key TEXT
  CHECK (home_image_key IS NULL OR length(home_image_key) BETWEEN 1 AND 300);
