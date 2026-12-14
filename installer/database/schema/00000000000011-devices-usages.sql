CREATE TABLE IF NOT EXISTS devices_usages (
    id          TEXT PRIMARY KEY
                CHECK (trim(id) <> ''),
    name        TEXT NOT NULL
                CHECK (trim(name) <> ''),
    description TEXT
);
