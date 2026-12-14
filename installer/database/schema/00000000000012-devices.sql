CREATE TABLE IF NOT EXISTS devices (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT,
    address     TEXT,
    family      TEXT,
    family_id   TEXT,
    matter_id   TEXT,
    place       TEXT,
    description TEXT,
    type        TEXT,
    usage       TEXT,
    mac         TEXT,
    on_map      TEXT,

    FOREIGN KEY (type)
        REFERENCES devices_types(id)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    FOREIGN KEY (usage)
        REFERENCES devices_usages(id)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_devices_type
    ON devices(type);

CREATE INDEX IF NOT EXISTS idx_devices_usage
    ON devices(usage);
