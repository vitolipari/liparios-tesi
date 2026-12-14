/*
 * Storico dei valori dei canali dei dispositivi, scritto dalle code (MQTT di
 * Shelly, servizio messaggi Tuya). All'avvio il Core rilegge l'ultima riga di
 * ogni canale, così un riavvio non perde lo stato dei dispositivi che dormono.
 * timestamp: istante della misura in millisecondi (come lastTime in cache).
 * value: valore del canale in JSON (true, 21.5, "open"); un valore assente
 * non si scrive. Le righe non si cancellano (decisione di Vito del 23/10),
 * nemmeno quando si elimina il dispositivo (Vito, 12/11): per questo device e
 * channel non hanno chiavi esterne, che le cancellerebbero in cascata. Di un
 * dispositivo eliminato restano gli id (devices.id e device_channels.id non si
 * riusano: AUTOINCREMENT).
 * timer: slot del timer (events_timers.id) che ha causato il cambio di stato;
 * scenario: scenario che lo ha causato, da collegare alla futura tabella.
 * Nessun riferimento per timer: gli slot si ricreano a ogni modifica del timer
 * e una FK cancellerebbe o azzererebbe lo storico (Vito, 23/10).
 * origin: origine del cambio di stato come la riporta il dispositivo, senza
 * traduzione (Shelly: HTTP_in, switch, SHC, timer interno dello Shelly, ...);
 * null se l'integrazione non la riporta (Tuya, Shelly Gen1, Matter).
 * action: comando di LipariOS (TIPO:VALORE) che ha causato il cambio; null se
 * il cambio non viene da LipariOS (Vito, 09/11).
 * Copia anche in ensure-device-persistence.sql del Core (DB-07).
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

/* ultima misura di un canale all'avvio e intervalli di tempo per i grafici */
CREATE INDEX IF NOT EXISTS idx_storical_device_data_channel_timestamp
    ON storical_device_data(channel, timestamp);
