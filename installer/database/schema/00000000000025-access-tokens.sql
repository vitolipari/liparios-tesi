CREATE TABLE IF NOT EXISTS accesstokens (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user        INTEGER NOT NULL,
    token       TEXT NOT NULL,
    exp         TEXT
);