CREATE TABLE IF NOT EXISTS permissions_roles (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    role       TEXT NOT NULL,
    permission TEXT NOT NULL
);
