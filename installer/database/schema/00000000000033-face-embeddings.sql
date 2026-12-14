CREATE TABLE IF NOT EXISTS face_embeddings (
    id              TEXT PRIMARY KEY,
    visitor_id      TEXT NOT NULL,
    vision_asset_id TEXT NOT NULL,
    model_name      TEXT NOT NULL,
    model_version   TEXT NOT NULL,
    dimensions      INTEGER NOT NULL CHECK (dimensions > 0),
    embedding       TEXT NOT NULL,
    enabled         INTEGER NOT NULL DEFAULT 1
                    CHECK (enabled IN (0, 1)),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,

    FOREIGN KEY (visitor_id)
        REFERENCES visitors(id)
        ON UPDATE CASCADE
        ON DELETE CASCADE,

    FOREIGN KEY (vision_asset_id)
        REFERENCES vision_assets(id)
        ON UPDATE CASCADE
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_face_embeddings_visitor
    ON face_embeddings(visitor_id, enabled);

CREATE INDEX IF NOT EXISTS idx_face_embeddings_asset
    ON face_embeddings(vision_asset_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_face_embeddings_model_asset
    ON face_embeddings(vision_asset_id, model_name, model_version);
