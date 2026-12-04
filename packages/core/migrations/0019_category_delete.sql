-- Deleting a category (sysadmin, deleteCategory in db/categories.ts).

-- Count and move a category's products without scanning the table.
CREATE INDEX products_category ON products (category_id);

-- Slugs of deleted categories: the store 301s /<section>/<slug> and /shop/<slug>
-- to the section page instead of a 404. Only read when no category has the slug.
CREATE TABLE category_redirects (
  slug       TEXT PRIMARY KEY,
  deleted_at TEXT NOT NULL
) WITHOUT ROWID;
