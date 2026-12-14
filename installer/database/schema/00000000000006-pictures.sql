CREATE TABLE IF NOT EXISTS pictures (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT,
    mime_types  TEXT,
    content     TEXT,
    path        TEXT,
    created     TEXT
);