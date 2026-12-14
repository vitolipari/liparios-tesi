CREATE TABLE IF NOT EXISTS events_timers (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    timer           INTEGER NOT NULL,
    trigger_time    TEXT NOT NULL,
    slot_until      TEXT NOT NULL
);