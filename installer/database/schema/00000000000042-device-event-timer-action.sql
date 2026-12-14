CREATE TABLE IF NOT EXISTS device_event_timer_action (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    action          INTEGER NOT NULL,
    device          INTEGER NOT NULL,
    mapping         TEXT
);
