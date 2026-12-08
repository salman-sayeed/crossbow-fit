-- Manual orders (admin "New order"): where the order came from and who typed it in.
-- 'website' = placed on the store's checkout. Every other value = entered by staff.
ALTER TABLE orders ADD COLUMN source TEXT NOT NULL DEFAULT 'website'
  CHECK (source IN ('website', 'facebook', 'instagram', 'whatsapp', 'phone', 'walkin', 'other'));
-- Admin who created a manual order (NULL for website orders).
ALTER TABLE orders ADD COLUMN created_by INTEGER REFERENCES admins (id);
