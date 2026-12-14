CREATE TABLE IF NOT EXISTS profiles (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    username        TEXT NOT NULL,
    email           TEXT UNIQUE NOT NULL,
    password        TEXT,
    mobile          TEXT UNIQUE NOT NULL,
    picture         TEXT,
    authorizations  TEXT
);
