CREATE TABLE IF NOT EXISTS timers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    enabled     INTEGER DEFAULT 1,
    is_holidays INTEGER DEFAULT 0,
    weeks       INTEGER NOT NULL,
    begin       TEXT,
    finish      TEXT,
    exclusions  TEXT,
    note        TEXT,
    payload     TEXT
);