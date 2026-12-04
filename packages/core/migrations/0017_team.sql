-- Admin part 2, step 4: team page + My account.

-- Set when someone else sets the password (new member, reset). The member must
-- choose their own password before they can use the admin.
ALTER TABLE admins ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1));

-- The sysadmin may change their own name and password on "My account" (the code
-- only allows that for the logged-in admin's own row, with the current password).
-- Role, active, email, permissions, id and delete stay locked for everyone.
DROP TRIGGER admins_protect_sysadmin_update;
CREATE TRIGGER admins_protect_sysadmin_update
BEFORE UPDATE ON admins
WHEN OLD.role = 'sysadmin' AND (
  NEW.role IS NOT OLD.role OR
  NEW.active IS NOT OLD.active OR
  NEW.email IS NOT OLD.email OR
  NEW.permissions IS NOT OLD.permissions OR
  NEW.must_change_password IS NOT OLD.must_change_password OR
  NEW.id IS NOT OLD.id
)
BEGIN
  SELECT RAISE(ABORT, 'sysadmin is protected');
END;
