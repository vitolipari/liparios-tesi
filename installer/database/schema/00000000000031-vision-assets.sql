CREATE TABLE IF NOT EXISTS vision_assets (
    id                   TEXT PRIMARY KEY,
    asset_type           TEXT NOT NULL
                         CHECK (asset_type IN ('FACE_CROP', 'PERSON_FRAME', 'MANUAL_PHOTO', 'UNKNOWN_FACE')),
    origin_type          TEXT NOT NULL
                         CHECK (origin_type IN ('VISION', 'UPLOAD', 'IMPORT')),
    source_id            TEXT,
    relative_path        TEXT NOT NULL UNIQUE,
    mime_type            TEXT NOT NULL,
    width                INTEGER CHECK (width IS NULL OR width > 0),
    height               INTEGER CHECK (height IS NULL OR height > 0),
    size_bytes           INTEGER CHECK (size_bytes IS NULL OR size_bytes >= 0),
    sha256               TEXT,
    quality_score        REAL CHECK (quality_score IS NULL OR (quality_score >= 0 AND quality_score <= 1)),
    detection_confidence REAL CHECK (detection_confidence IS NULL OR (detection_confidence >= 0 AND detection_confidence <= 1)),
    status               TEXT NOT NULL DEFAULT 'PENDING'
                         CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'DELETED')),
    captured_at          TEXT,
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_vision_assets_status
    ON vision_assets(status, asset_type);

CREATE INDEX IF NOT EXISTS idx_vision_assets_sha256
    ON vision_assets(sha256)
    WHERE sha256 IS NOT NULL;
