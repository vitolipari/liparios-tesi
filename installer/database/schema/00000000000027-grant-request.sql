CREATE TABLE IF NOT EXISTS grant_requests (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    subscriber      INTEGER NOT NULL,
    exp             TEXT
);

