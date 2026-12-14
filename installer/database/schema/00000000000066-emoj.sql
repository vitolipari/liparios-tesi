CREATE TABLE IF NOT EXISTS emoj (
    id          INTEGER PRIMARY KEY,
    unicode     TEXT NOT NULL,
    bytes       TEXT NOT NULL,
    description TEXT NOT NULL
);
