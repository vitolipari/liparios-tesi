import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';
import {addDeviceCacheListener, clearDeviceCache, getDeviceFromCache, replaceDeviceCache} from '../device.cache';
import {DeviceType} from '../device.model';
import {ENSURE_DEVICE_PERSISTENCE_SQL} from '../device.sql';

// services/database apre il database già all'import: percorso temporaneo prima di caricare il service
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-device-delete-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

// tabelle dell'installer toccate dall'eliminazione: quelle con le chiavi esterne verso devices e device_channels
// arrivano da ensure-device-persistence.sql, eseguito dopo questo schema
const SCHEMA = `
CREATE TABLE IF NOT EXISTS devices (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT,
    address     TEXT,
    family      TEXT,
    family_id   TEXT,
    matter_id   TEXT,
    place       TEXT,
    description TEXT,
    type        TEXT,
    usage       TEXT,
    mac         TEXT,
    on_map      TEXT
);
CREATE TABLE IF NOT EXISTS zones (
    id              INTEGER PRIMARY KEY,
    name            TEXT NOT NULL,
    device_list     TEXT,
    on_map          TEXT,
    picture         TEXT
);
CREATE TABLE IF NOT EXISTS devices_groups (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT,
    description TEXT,
    devicesIds  TEXT
);
CREATE TABLE IF NOT EXISTS device_event_timer_action (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    action          INTEGER NOT NULL,
    device          INTEGER NOT NULL,
    mapping         TEXT
);
CREATE TABLE IF NOT EXISTS scenarios (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    enabled     INTEGER DEFAULT 1,
    description TEXT,
    is_immediate INTEGER DEFAULT 0,
    weeks       INTEGER DEFAULT 127,
    is_holidays INTEGER DEFAULT 1,
    begin_time  TEXT DEFAULT '00:00',
    end_time    TEXT DEFAULT '24:00'
);
`;

const SCENARIOS_SCHEMA = `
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
CREATE TABLE IF NOT EXISTS scenario_actions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario            INTEGER NOT NULL,
    channel             INTEGER NOT NULL,
    action              TEXT NOT NULL,
    FOREIGN KEY(scenario) REFERENCES scenarios(id) ON DELETE CASCADE,
    FOREIGN KEY(channel) REFERENCES device_channels(id) ON DELETE CASCADE
);
`;

// tre dispositivi: 1 e 2 sono due componenti dello stesso hardware (id 1), il 3 ha il suo (id 2).
// Il dispositivo 1 è in una stanza scritta male, in due gruppi, in un timer, negli eventi e nelle azioni dello scenario
const DATA = `
INSERT INTO devices(id, name, family) VALUES (1, 'Luce cucina', 'shelly'), (2, 'Luce studio', 'shelly'), (3, 'Sensore', 'tuya');
INSERT INTO device_hardware(id, family, integration, external_id) VALUES (1, 'shelly', 'shelly', 'shelly-doppio'), (2, 'tuya', 'tuya', 'tuya-sensore');
INSERT INTO device_hardware_bindings(device, hardware, component) VALUES (1, 1, 'switch:0'), (2, 1, 'switch:1'), (3, 2, NULL);
INSERT INTO device_channels(id, device, position, channel_key, kind, value_type, writable) VALUES
    (1, 1, 0, 'output', 'STATE', 'BOOLEAN', 1),
    (2, 2, 0, 'output', 'STATE', 'BOOLEAN', 1),
    (3, 3, 0, 'humidity', 'MEASUREMENT', 'NUMBER', 0);
INSERT INTO device_matter(device, mode) VALUES (1, 'BRIDGED'), (2, 'BRIDGED');
INSERT INTO storical_device_data(device, timestamp, channel, value) VALUES (1, 1000, 1, 'true'), (2, 1000, 2, 'false'), (3, 1000, 3, '55');
INSERT INTO device_event_timer_action(action, device, mapping) VALUES (10, 1, 'output'), (10, 2, 'output'), (11, 3, NULL);
INSERT INTO zones(id, name, device_list) VALUES (1, 'Cucina', ' ,1, 2,,1'), (2, 'Bagno', '3'), (3, 'Vuota', '');
INSERT INTO devices_groups(id, name, devicesIds) VALUES (1, 'Luci', '3,1,2'), (2, 'Solo cucina', '1'), (3, 'Altro', '2');
INSERT INTO scenarios(id, name, enabled) VALUES (1, 'Ventola', 1);
INSERT INTO scenario_triggers(scenario, channel, event_value_from) VALUES (1, 3, '54'), (1, 1, NULL);
INSERT INTO scenario_actions(scenario, channel, action) VALUES (1, 1, 'POWER:ON'), (1, 2, 'POWER:ON');
`;

const device = (id: number): DeviceType => ({
	id,
	family: 'shelly',
	hardware: {id: `hardware-${id}`, name: `Hardware ${id}`, gen: 3, config: {}, status: {}},
	name: `Device ${id}`,
	channel: [],
	status: [],
	lastTime: []
} as unknown as DeviceType);

// rimozioni comunicate dalla cache ai suoi ascoltatori (Bridge Matter, WebSocket): device null
const removedFromCache: string[] = [];

const loadDatabase = () => import('../../../services/database');
const loadService = () => import('../device.service');

// valori di una colonna, nell'ordine della query
const column = (sql: string): Promise<any[]> => (
	loadDatabase()
		.then(database => database.readFromDb(sql))
		.then((rows: any[]) => rows.map((row: any) => Object.values(row)[0]))
);

before(() => (
	loadDatabase()
		.then(database => Promise.all([database, database.executeScriptToDb(SCHEMA)]))
		.then(([database]) => Promise.all([database, database.executeScriptToDb(readFileSync(path.resolve(ENSURE_DEVICE_PERSISTENCE_SQL), 'utf8'))]))
		.then(([database]) => Promise.all([database, database.executeScriptToDb(SCENARIOS_SCHEMA)]))
		.then(([database]) => database.executeScriptToDb(DATA))
		.then(() => {
			addDeviceCacheListener((deviceID: string, cached: DeviceType | null) => {
				if( !cached ) {
					removedFromCache.push(deviceID);
				}
			});
		})
));

after(() => {
	clearDeviceCache();
	rmSync(testDirectory, {recursive: true, force: true});
});

test('deleteDevices rifiuta id non validi e la cache non pronta, senza eliminare nulla', () => (
	loadService()
		.then(service => {
			clearDeviceCache();
			return Promise.all([
				service,
				assert.rejects(service.deleteDevices('1'), /non pronto/)
			]);
		})
		.then(([service]) => {
			replaceDeviceCache([1, 2, 3].map((id: number) => ({device: device(id), mqttDeviceId: `mqtt-${id}`})));
			return Promise.all([
				assert.rejects(service.deleteDevices(''), /non valido/),
				assert.rejects(service.deleteDevices('abc,0,-4, '), /non valido/)
			]);
		})
		.then(() => column('SELECT id FROM devices ORDER BY id'))
		.then((deviceIDs: number[]) => {
			assert.deepEqual(deviceIDs, [1, 2, 3]);
			assert.deepEqual(removedFromCache, []);
		})
));

test('deleteDevices elimina i dispositivi e li toglie da timer, stanze, gruppi, scenari e cache; lo storico resta', () => (
	loadService()
		// id ripetuti, con spazi e non numerici: contano una volta sola gli interi positivi
		.then(service => service.deleteDevices('1, 3,1,x'))
		.then((deletedDevices: number) => {
			assert.equal(deletedDevices, 2);
			return Promise.all([
				column('SELECT id FROM devices ORDER BY id'),
				// l'hardware 1 serve ancora al dispositivo 2, il 2 non serve più a nessuno
				column('SELECT id FROM device_hardware ORDER BY id'),
				column('SELECT device FROM device_hardware_bindings ORDER BY device'),
				column('SELECT id FROM device_channels ORDER BY id'),
				column('SELECT device FROM device_matter ORDER BY device'),
				// lo storico resta anche per i dispositivi eliminati (Vito, 12/11)
				column('SELECT device FROM storical_device_data ORDER BY device'),
				column('SELECT device FROM device_event_timer_action ORDER BY device'),
				column('SELECT device_list FROM zones ORDER BY id'),
				column('SELECT devicesIds FROM devices_groups ORDER BY id'),
				// lo scenario resta ed è ancora abilitato, senza l'evento e l'azione dei dispositivi eliminati
				column('SELECT enabled FROM scenarios ORDER BY id'),
				column('SELECT channel FROM scenario_triggers ORDER BY id'),
				column('SELECT channel FROM scenario_actions ORDER BY id'),
				column('PRAGMA foreign_key_check')
			]);
		})
		.then(([deviceIDs, hardwareIDs, bindings, channels, matter, storical, timerDevices, rooms, groups, scenarios, triggers, actions, brokenKeys]) => {
			assert.deepEqual(deviceIDs, [2]);
			assert.deepEqual(hardwareIDs, [1]);
			assert.deepEqual(bindings, [2]);
			assert.deepEqual(channels, [2]);
			assert.deepEqual(matter, [2]);
			assert.deepEqual(storical, [1, 2, 3]);
			assert.deepEqual(timerDevices, [2]);
			assert.deepEqual(rooms, ['2', '', '']);
			assert.deepEqual(groups, ['2', null, '2']);
			assert.deepEqual(scenarios, [1]);
			assert.deepEqual(triggers, []);
			assert.deepEqual(actions, [2]);
			assert.deepEqual(brokenKeys, []);

			assert.equal(getDeviceFromCache(1), null);
			assert.equal(getDeviceFromCache(3), null);
			assert.notEqual(getDeviceFromCache(2), null);
			assert.deepEqual(removedFromCache, ['1', '3']);
		})
));

test('deleteDevices elimina l\'hardware con il suo ultimo dispositivo e non fallisce su un id già eliminato', () => (
	loadService()
		.then(service => Promise.all([service, service.deleteDevices('2')]))
		.then(([service, deletedDevices]) => {
			assert.equal(deletedDevices, 1);
			// già eliminato: nessun errore e nessuna riga toccata, così due richieste uguali non danno errore alla PWA
			return service.deleteDevices('2');
		})
		.then((deletedDevices: number) => {
			assert.equal(deletedDevices, 0);
			return Promise.all([
				column('SELECT id FROM devices'),
				column('SELECT id FROM device_hardware'),
				column('SELECT device_list FROM zones ORDER BY id'),
				column('SELECT devicesIds FROM devices_groups ORDER BY id'),
				column('SELECT id FROM scenarios'),
				column('SELECT id FROM scenario_actions')
			]);
		})
		.then(([deviceIDs, hardwareIDs, rooms, groups, scenarios, actions]) => {
			assert.deepEqual(deviceIDs, []);
			assert.deepEqual(hardwareIDs, []);
			assert.deepEqual(rooms, ['', '', '']);
			assert.deepEqual(groups, [null, null, null]);
			assert.deepEqual(scenarios, [1]);
			assert.deepEqual(actions, []);
		})
));
