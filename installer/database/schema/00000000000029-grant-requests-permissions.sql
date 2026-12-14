CREATE TABLE IF NOT EXISTS grant_requests_permissions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    request         INTEGER NOT NULL,
    permission      TEXT NOT NULL,
    delegator       INTEGER
);
