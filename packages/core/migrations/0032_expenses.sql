-- Business expenses (finance.view: sysadmin + admins). `date` = Dhaka day YYYY-MM-DD.
CREATE TABLE expenses (
  id          INTEGER PRIMARY KEY,
  date        TEXT    NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  category    TEXT    NOT NULL CHECK (category IN ('ads', 'packaging', 'photoshoot', 'production', 'salary', 'other')),
  amount      INTEGER NOT NULL CHECK (amount > 0),  -- whole taka
  currency    TEXT    NOT NULL DEFAULT 'BDT',
  note        TEXT    NOT NULL DEFAULT '',
  created_by  INTEGER REFERENCES admins (id),
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);
-- Month list, monthly totals and the Profit report's range sum: all ranges on date.
CREATE INDEX expenses_date ON expenses (date, id);
