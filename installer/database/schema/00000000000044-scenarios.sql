CREATE TABLE IF NOT EXISTS scenarios (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    enabled     INTEGER DEFAULT 1,
    description TEXT,
    is_immediate INTEGER DEFAULT 0,
    -- giorni (maschera dei timer: lun 1 ... dom 64), festivi e orario da begin_time compreso a end_time escluso
    -- (HH:MM, '24:00' fine giornata); i default valgono sempre, anche per gli scenari ripristinati dall'installer
    weeks       INTEGER DEFAULT 127,
    is_holidays INTEGER DEFAULT 1,
    begin_time  TEXT DEFAULT '00:00',
    end_time    TEXT DEFAULT '24:00'
);

CREATE INDEX IF NOT EXISTS idx_scenarios ON scenarios(id, name);
