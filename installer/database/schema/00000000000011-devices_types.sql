CREATE TABLE IF NOT EXISTS devices_types (
    id          TEXT PRIMARY KEY
                CHECK (trim(id) <> ''),
    name        TEXT NOT NULL
                CHECK (trim(name) <> ''),
    category    TEXT NOT NULL
                CHECK (trim(category) <> ''),
    description TEXT,

    FOREIGN KEY (category)
        REFERENCES category_devices(id)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_devices_types_category
    ON devices_types(category);
