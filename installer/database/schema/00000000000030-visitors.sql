CREATE TABLE IF NOT EXISTS visitors (
    id                  TEXT PRIMARY KEY,
    profile_id          INTEGER,
    display_name        TEXT NOT NULL,
    description         TEXT,
    status              TEXT NOT NULL DEFAULT 'ACTIVE'
                        CHECK (status IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
    recognition_enabled INTEGER NOT NULL DEFAULT 1
                        CHECK (recognition_enabled IN (0, 1)),
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL,

    FOREIGN KEY (profile_id)
        REFERENCES profiles(id)
        ON UPDATE CASCADE
        ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_visitors_profile_id
    ON visitors(profile_id)
    WHERE profile_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_visitors_recognition
    ON visitors(status, recognition_enabled);
