CREATE TABLE IF NOT EXISTS devices_groups (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT,
    description TEXT,
    devicesIds  TEXT
);

CREATE INDEX IF NOT EXISTS idx_devices_group
    ON devices_groups(id);

