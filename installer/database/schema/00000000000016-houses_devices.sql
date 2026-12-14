CREATE TABLE IF NOT EXISTS houses_devices (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    device        INTEGER NOT NULL,
    house       INTEGER NOT NULL
);