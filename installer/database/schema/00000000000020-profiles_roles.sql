CREATE TABLE IF NOT EXISTS profiles_roles (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    role       TEXT NOT NULL,
    profile INTEGER NOT NULL
);
