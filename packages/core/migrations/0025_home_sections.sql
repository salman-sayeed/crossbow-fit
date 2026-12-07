-- Home page sections (admin → Homepage → Sections): order, show/hide and
-- "avoid repeating products" now live in settings.homeLayout. Carry over the
-- old settings.homeSections {newArrivals, bestSelling} show/hide flags.
UPDATE settings
SET data = json_remove(
  json_set(data, '$.homeLayout', json_object(
    'avoidRepeats', json('true'),
    'sections', json_array(
      json_object('id', 'hero', 'visible', json('true')),
      json_object('id', 'categories', 'visible', json('true')),
      json_object('id', 'newArrivals', 'visible', json(CASE WHEN json_extract(data, '$.homeSections.newArrivals') = 0 THEN 'false' ELSE 'true' END)),
      json_object('id', 'featuredDrop', 'visible', json('true')),
      json_object('id', 'bestSelling', 'visible', json(CASE WHEN json_extract(data, '$.homeSections.bestSelling') = 0 THEN 'false' ELSE 'true' END)),
      json_object('id', 'onSale', 'visible', json('true')),
      json_object('id', 'brandStory', 'visible', json('true'))
    )
  )),
  '$.homeSections'
)
WHERE id = 1 AND json_type(data, '$.homeSections') = 'object' AND json_type(data, '$.homeLayout') IS NULL;

-- "On sale" (home section and /shop?sale=1): only products with a compare-at
-- price above the price. Query with exactly: compare_at_price > price.
CREATE INDEX products_on_sale ON products (status, in_stock) WHERE compare_at_price > price;
