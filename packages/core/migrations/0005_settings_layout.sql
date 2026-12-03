-- Settings for the store layout (header, announcement bar, footer).
-- settings.data is a JSON document validated by zod (schema/settings.ts):
--   announcement (string)          → announcements (string[])
--   contact.facebook/instagram     → socials.{facebook, instagram, tiktok}
--   new: contact.address, contact.mapUrl, contact.messenger, paymentMethods
-- Business values are filled in only where nothing is set yet. No row = no change
-- (the store uses defaults with the store closed until an admin saves settings).
UPDATE settings
SET data = json_set(
  json_remove(data, '$.announcement', '$.contact.facebook', '$.contact.instagram'),
  '$.announcements',
    CASE WHEN trim(coalesce(json_extract(data, '$.announcement'), '')) = ''
      THEN json_array('Cash on delivery all over Bangladesh')
      ELSE json_array(trim(json_extract(data, '$.announcement')))
    END,
  '$.socials', json_object(
    'facebook', coalesce(json_extract(data, '$.contact.facebook'), ''),
    'instagram', coalesce(json_extract(data, '$.contact.instagram'), ''),
    'tiktok', ''
  ),
  '$.contact', json_object(
    'phone', CASE WHEN coalesce(json_extract(data, '$.contact.phone'), '') = ''
      THEN '+880 1895 681526' ELSE json_extract(data, '$.contact.phone') END,
    'whatsapp', coalesce(json_extract(data, '$.contact.whatsapp'), ''),
    'email', CASE WHEN coalesce(json_extract(data, '$.contact.email'), '') = ''
      THEN 'getcrossbow@gmail.com' ELSE json_extract(data, '$.contact.email') END,
    'address', 'West Kafrul, Agargaon, Dhaka 1207',
    'mapUrl', 'https://maps.app.goo.gl/9oka1ZL5PWhXBoD9A',
    'messenger', ''
  ),
  '$.paymentMethods', json('{"cod":true,"bkash":true,"nagad":true,"bank":false,"card":false}')
),
updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 1;
