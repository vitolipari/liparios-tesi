CREATE TABLE IF NOT EXISTS visitor_vision_assets (
    visitor_id       TEXT NOT NULL,
    vision_asset_id  TEXT NOT NULL,
    association_type TEXT NOT NULL DEFAULT 'REFERENCE'
                     CHECK (association_type IN ('REFERENCE', 'TRAINING', 'PROFILE', 'EXCLUDED')),
    is_primary       INTEGER NOT NULL DEFAULT 0
                     CHECK (is_primary IN (0, 1)),
    created_at       TEXT NOT NULL,

    PRIMARY KEY (visitor_id, vision_asset_id),

    FOREIGN KEY (visitor_id)
        REFERENCES visitors(id)
        ON UPDATE CASCADE
        ON DELETE CASCADE,

    FOREIGN KEY (vision_asset_id)
        REFERENCES vision_assets(id)
        ON UPDATE CASCADE
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_visitor_vision_assets_asset
    ON visitor_vision_assets(vision_asset_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_visitor_primary_asset
    ON visitor_vision_assets(visitor_id)
    WHERE is_primary = 1;
