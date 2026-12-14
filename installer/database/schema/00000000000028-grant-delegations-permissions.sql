CREATE TABLE IF NOT EXISTS grant_delegations_permissions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    delegation      INTEGER NOT NULL,
    permission      TEXT NOT NULL,
    subscriber      INTEGER
);
