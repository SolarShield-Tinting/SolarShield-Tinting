-- SolarShield admin: quote requests + booked jobs.
-- Dates are local Florida days as 'YYYY-MM-DD'; timestamps are UTC ISO strings.

CREATE TABLE IF NOT EXISTS requests (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at      TEXT    NOT NULL,
  name            TEXT    NOT NULL,
  phone           TEXT    NOT NULL,
  service         TEXT    NOT NULL DEFAULT '',
  vehicle_count   INTEGER,
  vehicle_details TEXT    NOT NULL DEFAULT '',
  details         TEXT    NOT NULL DEFAULT '',
  preferred_date  TEXT,                         -- customer's wish, may be null
  preferred_time  TEXT    NOT NULL DEFAULT 'flexible', -- morning | afternoon | flexible
  source          TEXT    NOT NULL DEFAULT '',  -- page the form was sent from
  status          TEXT    NOT NULL DEFAULT 'new', -- new | contacted | booked | lost | archived
  admin_notes     TEXT    NOT NULL DEFAULT '',
  ip_hash         TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS requests_status ON requests(status, created_at);
CREATE INDEX IF NOT EXISTS requests_ip ON requests(ip_hash, created_at);

CREATE TABLE IF NOT EXISTS bookings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    TEXT    NOT NULL,
  request_id    INTEGER REFERENCES requests(id),
  date          TEXT    NOT NULL,               -- YYYY-MM-DD
  slot          TEXT    NOT NULL DEFAULT 'morning', -- morning | afternoon | allday
  start_time    TEXT,                           -- optional 'HH:MM'
  duration_min  INTEGER NOT NULL DEFAULT 120,
  name          TEXT    NOT NULL,
  phone         TEXT    NOT NULL DEFAULT '',
  address       TEXT    NOT NULL DEFAULT '',
  service       TEXT    NOT NULL DEFAULT '',
  vehicle       TEXT    NOT NULL DEFAULT '',
  price         TEXT    NOT NULL DEFAULT '',
  notes         TEXT    NOT NULL DEFAULT '',
  status        TEXT    NOT NULL DEFAULT 'confirmed' -- confirmed | done | cancelled
);
CREATE INDEX IF NOT EXISTS bookings_date ON bookings(date, status);
