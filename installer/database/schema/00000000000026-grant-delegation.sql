CREATE TABLE IF NOT EXISTS grant_delegations (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    delegator       INTEGER NOT NULL,
    exp             TEXT
);
