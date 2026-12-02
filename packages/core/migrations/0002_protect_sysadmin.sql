-- The sysadmin can't be edited, disabled, demoted or deleted by anyone, through
-- any endpoint. Enforced by the database so no code path can get around it.
-- Only last_login_at may change (it is updated on login).
-- (A second sysadmin is already blocked by the admins_one_sysadmin index.)

CREATE TRIGGER admins_protect_sysadmin_update
BEFORE UPDATE ON admins
WHEN OLD.role = 'sysadmin' AND (
  NEW.role IS NOT OLD.role OR
  NEW.active IS NOT OLD.active OR
  NEW.name IS NOT OLD.name OR
  NEW.email IS NOT OLD.email OR
  NEW.password_hash IS NOT OLD.password_hash OR
  NEW.permissions IS NOT OLD.permissions OR
  NEW.id IS NOT OLD.id
)
BEGIN
  SELECT RAISE(ABORT, 'sysadmin is protected');
END;

CREATE TRIGGER admins_protect_sysadmin_delete
BEFORE DELETE ON admins
WHEN OLD.role = 'sysadmin'
BEGIN
  SELECT RAISE(ABORT, 'sysadmin is protected');
END;
