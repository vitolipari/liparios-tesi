CREATE TABLE IF NOT EXISTS sessions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    open_at        TEXT NOT NULL,
    exp       TEXT,
    key TEXT,
    salt TEXT,
    secret TEXT,
    private_key TEXT,
    public_key TEXT,
    external_public_key TEXT
);