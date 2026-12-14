/*
 * Azioni di uno scenario: comando (per esempio POWER:ON, POWER:OFF, SET:50) sul canale di un dispositivo,
 * eseguite in ordine di id. channel è l'id di device_channels, come in scenario_triggers.
 */
CREATE TABLE IF NOT EXISTS scenario_actions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario            INTEGER NOT NULL,
    channel             INTEGER NOT NULL,
    action              TEXT NOT NULL,
    FOREIGN KEY(scenario) REFERENCES scenarios(id) ON DELETE CASCADE,
    FOREIGN KEY(channel) REFERENCES device_channels(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scenario_actions ON scenario_actions(scenario, channel);
