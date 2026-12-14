CREATE TABLE IF NOT EXISTS device_hardware (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    family              TEXT NOT NULL,
    integration         TEXT NOT NULL,
    external_id         TEXT NOT NULL,
    mac                 TEXT,
    model               TEXT,
    generation          INTEGER CHECK(generation IS NULL OR generation >= 1),
    last_known_address  TEXT,
    firmware            TEXT,
    product_name        TEXT,
    host_name           TEXT,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(integration, external_id)
);

CREATE INDEX IF NOT EXISTS idx_device_hardware_family
    ON device_hardware(family);

CREATE TABLE IF NOT EXISTS device_hardware_bindings (
    device      INTEGER PRIMARY KEY,
    hardware    INTEGER NOT NULL,
    component   TEXT,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    FOREIGN KEY(device) REFERENCES devices(id) ON DELETE CASCADE,
    FOREIGN KEY(hardware) REFERENCES device_hardware(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_device_hardware_bindings_hardware
    ON device_hardware_bindings(hardware);

CREATE UNIQUE INDEX IF NOT EXISTS idx_device_hardware_bindings_component
    ON device_hardware_bindings(hardware, COALESCE(component, ''));

CREATE TABLE IF NOT EXISTS device_channels (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    device              INTEGER NOT NULL,
    position            INTEGER NOT NULL CHECK(position >= 0),
    channel_key         TEXT NOT NULL,
    kind                TEXT NOT NULL CHECK(kind IN ('STATE', 'SETTING', 'MEASUREMENT')),
    value_type          TEXT NOT NULL CHECK(value_type IN ('BOOLEAN', 'NUMBER', 'STRING')),
    unit                TEXT,
    readable            INTEGER NOT NULL DEFAULT 1 CHECK(readable IN (0, 1)),
    writable            INTEGER NOT NULL DEFAULT 0 CHECK(writable IN (0, 1)),
    vendor_component    TEXT,
    vendor_property     TEXT,
    min_value_json      TEXT,
    max_value_json      TEXT,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    FOREIGN KEY(device) REFERENCES devices(id) ON DELETE CASCADE,
    UNIQUE(device, position),
    UNIQUE(device, channel_key)
);

CREATE INDEX IF NOT EXISTS idx_device_channels_kind
    ON device_channels(kind);

/*
 * Migrazione idempotente dalle colonne fisiche del vecchio record combinato.
 * I database aggiornati hanno gia hardware e binding, quindi INSERT OR IGNORE
 * conserva i dati normalizzati piu completi.
 * Niente commenti "--": loadQuery porta lo script su una sola riga.
 */
INSERT OR IGNORE INTO device_hardware(
    family, integration, external_id, mac, last_known_address,
    created_at, updated_at
)
SELECT
    COALESCE(NULLIF(lower(trim(device.family)), ''), 'legacy'),
    COALESCE(NULLIF(lower(trim(device.family)), ''), 'legacy'),
    CASE
        WHEN lower(trim(COALESCE(device.family, ''))) = 'matter'
             AND NULLIF(trim(device.matter_id), '') IS NOT NULL
            THEN trim(device.matter_id)
        WHEN NULLIF(trim(device.family_id), '') IS NOT NULL
             AND (
                 SELECT count(*)
                 FROM devices duplicate
                 WHERE lower(trim(COALESCE(duplicate.family, '')))
                       = lower(trim(COALESCE(device.family, '')))
                   AND trim(COALESCE(duplicate.family_id, ''))
                       = trim(device.family_id)
             ) = 1
            THEN trim(device.family_id)
        ELSE 'legacy:' || device.id
    END,
    device.mac,
    device.address,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM devices device;

INSERT OR IGNORE INTO device_hardware_bindings(
    device, hardware, component, created_at, updated_at
)
SELECT
    device.id,
    hardware.id,
    NULL,
    hardware.created_at,
    hardware.updated_at
FROM devices device
INNER JOIN device_hardware hardware
    ON hardware.integration
       = COALESCE(NULLIF(lower(trim(device.family)), ''), 'legacy')
   AND hardware.external_id = CASE
       WHEN lower(trim(COALESCE(device.family, ''))) = 'matter'
            AND NULLIF(trim(device.matter_id), '') IS NOT NULL
           THEN trim(device.matter_id)
       WHEN NULLIF(trim(device.family_id), '') IS NOT NULL
            AND (
                SELECT count(*)
                FROM devices duplicate
                WHERE lower(trim(COALESCE(duplicate.family, '')))
                      = lower(trim(COALESCE(device.family, '')))
                  AND trim(COALESCE(duplicate.family_id, ''))
                      = trim(device.family_id)
            ) = 1
           THEN trim(device.family_id)
       ELSE 'legacy:' || device.id
   END;

/* Dopo la migrazione la sorgente autorevole e l'aggregato normalizzato. */
DROP TABLE IF EXISTS device_registry;

/*
 * Associazione Matter del dispositivo logico, al massimo una per dispositivo.
 * NATIVE: nodo commissionato nella fabric LipariOS, con fabric, node ID ed
 * endpoint del nodo. BRIDGED: dispositivo non Matter esposto dal Bridge.
 * In entrambi i casi bridge_endpoint_ids_json e l'endpoint pubblicato dal
 * Bridge di LipariOS, se il dispositivo vi e esposto.
 */
CREATE TABLE IF NOT EXISTS device_matter (
    device                      INTEGER PRIMARY KEY,
    mode                        TEXT NOT NULL CHECK(mode IN ('NATIVE', 'BRIDGED')),
    fabric_id                   TEXT,
    node_id                     TEXT,
    endpoint_ids_json           TEXT NOT NULL DEFAULT '[]',
    bridge_endpoint_ids_json    TEXT NOT NULL DEFAULT '[]',
    created_at                  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at                  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    FOREIGN KEY(device) REFERENCES devices(id) ON DELETE CASCADE,
    CHECK(mode = 'BRIDGED' OR node_id IS NOT NULL)
);

/*
 * Storico dei valori dei canali, scritto dalle code dei dispositivi; all'avvio
 * si rilegge l'ultima riga di ogni canale. timestamp in millisecondi, value in
 * JSON; le righe non si cancellano, nemmeno quando si elimina il dispositivo
 * (Vito, 12/11): device e channel non hanno chiavi esterne e di un dispositivo
 * eliminato restano gli id. timer: slot (events_timers.id) e scenario
 * che hanno causato il cambio, senza FK. origin: origine del cambio riportata
 * dal dispositivo, senza traduzione (null se l'integrazione non la riporta);
 * action: comando di LipariOS che ha causato il cambio. Copia dello schema 43
 * dell'installer (DB-07). Una tabella già esistente non cambia da qui: per le
 * colonne servono gli ALTER TABLE indicati nel registro del 09/11, per togliere
 * le chiavi esterne la ricostruzione indicata nel registro del 12/11.
 */
CREATE TABLE IF NOT EXISTS storical_device_data (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    device          INTEGER NOT NULL,
    timestamp       INTEGER NOT NULL,
    channel         INTEGER NOT NULL,
    value           TEXT NOT NULL,
    timer           INTEGER,
    scenario        INTEGER,
    origin          TEXT,
    action          TEXT
);

CREATE INDEX IF NOT EXISTS idx_storical_device_data_channel_timestamp
    ON storical_device_data(channel, timestamp);
