CREATE TABLE IF NOT EXISTS scenario_triggers (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario            INTEGER NOT NULL,
    channel             INTEGER NOT NULL,
    event_value_from    TEXT,
    event_value_to      TEXT,
    event_value_at      TEXT,
    FOREIGN KEY(scenario) REFERENCES scenarios(id) ON DELETE CASCADE,
    FOREIGN KEY(channel) REFERENCES device_channels(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scenario_triggers ON scenario_triggers(scenario, channel);


