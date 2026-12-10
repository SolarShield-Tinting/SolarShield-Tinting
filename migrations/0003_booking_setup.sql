-- Online booking, owner settings, route planning, push notifications.

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,   -- 'config' (prices/hours/switches), 'home' (route start, private)
  value      TEXT NOT NULL,      -- JSON
  updated_at TEXT NOT NULL
);

-- bookings: online ones arrive as status 'pending' until the owner OKs them.
ALTER TABLE bookings ADD COLUMN email      TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN source     TEXT NOT NULL DEFAULT 'admin';  -- admin | online
ALTER TABLE bookings ADD COLUMN quote_json TEXT NOT NULL DEFAULT '';       -- what the customer picked + price lines
ALTER TABLE bookings ADD COLUMN ip_hash    TEXT NOT NULL DEFAULT '';       -- rate limit only, never shown
ALTER TABLE bookings ADD COLUMN lat        REAL;
ALTER TABLE bookings ADD COLUMN lng        REAL;
ALTER TABLE bookings ADD COLUMN geo_addr   TEXT NOT NULL DEFAULT '';       -- address the lat/lng belong to
ALTER TABLE bookings ADD COLUMN route_pos  INTEGER;                        -- owner's saved order for the day
CREATE INDEX IF NOT EXISTS bookings_status ON bookings(status, date);
CREATE INDEX IF NOT EXISTS bookings_ip ON bookings(ip_hash, created_at);

CREATE TABLE IF NOT EXISTS push_subs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  label      TEXT NOT NULL DEFAULT ''
);
