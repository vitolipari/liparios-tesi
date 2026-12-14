CREATE TABLE IF NOT EXISTS actions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    type        INTEGER NOT NULL,
    name        TEXT NOT NULL,
    command     TEXT NOT NULL
);