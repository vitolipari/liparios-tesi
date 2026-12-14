CREATE TABLE IF NOT EXISTS category_devices (
    id          TEXT PRIMARY KEY
                CHECK (trim(id) <> ''),
    name        TEXT NOT NULL
                CHECK (trim(name) <> ''),
    description TEXT
);
