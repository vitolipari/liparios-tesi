CREATE TABLE IF NOT EXISTS devices_catalog_icons (
    name  TEXT PRIMARY KEY
          CHECK (trim(name) <> ''),
    label TEXT NOT NULL
          CHECK (trim(label) <> ''),
    svg   TEXT
          CHECK (svg IS NULL OR trim(svg) <> ''),
    emoj  TEXT
          CHECK (emoj IS NULL OR trim(emoj) <> ''),
    img   TEXT
          CHECK (img IS NULL OR trim(img) <> '')
);
