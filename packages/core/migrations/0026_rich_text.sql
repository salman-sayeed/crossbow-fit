-- Product description, fabric & care and size chart notes are now rich text
-- (HTML, sanitized on save). Turn old plain text into paragraphs once: text
-- escaped, blank lines split paragraphs, single line breaks become <br>.
-- (The store also converts any plain text it still finds on read.)
UPDATE products
SET description = '<p>' || replace(replace(replace(replace(replace(replace(trim(replace(description, char(13), '')),
      '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), char(10) || char(10), '</p><p>'), char(10), '<br>'), '<p><br>', '<p>') || '</p>'
WHERE trim(description) != '' AND description NOT LIKE '<%';

UPDATE products
SET fabric_care = '<p>' || replace(replace(replace(replace(replace(replace(trim(replace(fabric_care, char(13), '')),
      '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), char(10) || char(10), '</p><p>'), char(10), '<br>'), '<p><br>', '<p>') || '</p>'
WHERE trim(fabric_care) != '' AND fabric_care NOT LIKE '<%';

UPDATE size_charts
SET note = '<p>' || replace(replace(replace(replace(replace(replace(trim(replace(note, char(13), '')),
      '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), char(10) || char(10), '</p><p>'), char(10), '<br>'), '<p><br>', '<p>') || '</p>'
WHERE note IS NOT NULL AND trim(note) != '' AND note NOT LIKE '<%';
