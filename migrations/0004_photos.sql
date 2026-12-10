-- Job photos the owner uploads from the admin; shown on the gallery page (and homepage if picked).
CREATE TABLE IF NOT EXISTS photos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT    NOT NULL,
  category   TEXT    NOT NULL DEFAULT 'car',   -- car | truck | res-comm (matches the gallery filters)
  title      TEXT    NOT NULL DEFAULT '',
  subtitle   TEXT    NOT NULL DEFAULT '',
  on_home    INTEGER NOT NULL DEFAULT 0,       -- 1 = also in the homepage carousel
  hidden     INTEGER NOT NULL DEFAULT 0,       -- 1 = off the site, kept in the admin
  width      INTEGER NOT NULL DEFAULT 0,
  height     INTEGER NOT NULL DEFAULT 0,
  full       BLOB    NOT NULL,                 -- JPEG, max ~1600px (resized on the phone, location data stripped)
  thumb      BLOB    NOT NULL                  -- JPEG, ~640px
);
CREATE INDEX IF NOT EXISTS photos_live ON photos(hidden, created_at);
