-- Receipts made on the spot after a job. Money is stored in cents.
-- The customer opens their receipt at /r/<token>; the token is long and random so receipts can't be guessed.

CREATE TABLE IF NOT EXISTS receipts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at      TEXT    NOT NULL,
  token           TEXT    NOT NULL UNIQUE,
  booking_id      INTEGER REFERENCES bookings(id),
  customer        TEXT    NOT NULL,
  phone           TEXT    NOT NULL DEFAULT '',
  email           TEXT    NOT NULL DEFAULT '',
  service         TEXT    NOT NULL DEFAULT '',
  vehicle         TEXT    NOT NULL DEFAULT '',
  address         TEXT    NOT NULL DEFAULT '',
  items           TEXT    NOT NULL,               -- JSON: [{"desc": "...", "cents": 12345}]
  discount_cents  INTEGER NOT NULL DEFAULT 0,
  tip_cents       INTEGER NOT NULL DEFAULT 0,
  total_cents     INTEGER NOT NULL,
  paid_with       TEXT    NOT NULL DEFAULT 'cash', -- cash | card | zelle | venmo | cashapp | check | other
  note            TEXT    NOT NULL DEFAULT '',
  status          TEXT    NOT NULL DEFAULT 'paid'  -- paid | void
);
CREATE INDEX IF NOT EXISTS receipts_booking ON receipts(booking_id);
CREATE INDEX IF NOT EXISTS receipts_created ON receipts(created_at);
