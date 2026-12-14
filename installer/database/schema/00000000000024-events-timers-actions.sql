CREATE TABLE IF NOT EXISTS events_timers_actions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    event_timer     INTEGER NOT NULL,
    payload_in      TEXT,
    payload_out     TEXT
);