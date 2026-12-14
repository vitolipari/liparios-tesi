CREATE TABLE IF NOT EXISTS zones (
    id              INTEGER PRIMARY KEY,
    name            TEXT NOT NULL,
    device_list         TEXT,
    on_map         TEXT,
    picture    TEXT
);

CREATE INDEX IF NOT EXISTS idx_zones_id
    ON zones(id);

CREATE INDEX IF NOT EXISTS idx_zones_name
    ON zones(name);

/*
 * Migrazione idempotente da devices.place a zones.device_list: aggiunge alla
 * lista della zona i dispositivi che la indicano in place e non ci sono già.
 * Poi svuota place, che il Core non usa più: a una reinstallazione successiva
 * un dispositivo tolto da una stanza non vi rientra.
 * Su un database nuovo le tabelle sono vuote e lo script non fa nulla.
 */
UPDATE zones
SET device_list = trim(
    COALESCE(device_list, '') || ',' || (
        SELECT group_concat(device.id, ',')
        FROM devices device
        WHERE trim(CAST(device.place AS TEXT)) = CAST(zones.id AS TEXT)
          AND instr(
              ',' || replace(COALESCE(zones.device_list, ''), ' ', '') || ',',
              ',' || device.id || ','
          ) = 0
    ),
    ','
)
WHERE EXISTS (
    SELECT 1
    FROM devices device
    WHERE trim(CAST(device.place AS TEXT)) = CAST(zones.id AS TEXT)
      AND instr(
          ',' || replace(COALESCE(zones.device_list, ''), ' ', '') || ',',
          ',' || device.id || ','
      ) = 0
);

UPDATE devices
SET place = NULL
WHERE place IS NOT NULL;
