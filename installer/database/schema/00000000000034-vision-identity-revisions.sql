CREATE TABLE IF NOT EXISTS vision_identity_revisions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    revision   INTEGER NOT NULL UNIQUE CHECK (revision > 0),
    reason     TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_vision_identity_revisions_created
    ON vision_identity_revisions(created_at);
