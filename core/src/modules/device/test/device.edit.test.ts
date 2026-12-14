import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';
import {clearDeviceCache, getDeviceFromCache, replaceDeviceCache} from '../device.cache';
import {DeviceType, ZoneType} from '../device.model';
import {ENSURE_DEVICE_PERSISTENCE_SQL} from '../device.sql';

// services/database apre il database già all'import: percorso temporaneo prima di caricare il service
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-device-edit-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

// tassonomia minima per il catalogo e tabelle della modifica; hardware, binding e canali da ensure-device-persistence.sql
const SCHEMA = `
CREATE TABLE category_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT);
CREATE TABLE devices_types (id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, description TEXT);
CREATE TABLE devices_usages (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT);
CREATE TABLE devices_catalog_icons (name TEXT PRIMARY KEY, label TEXT NOT NULL, svg TEXT, emoj TEXT, img TEXT);
CREATE TABLE zones (id INTEGER PRIMARY KEY, name TEXT NOT NULL, device_list TEXT, on_map TEXT, picture TEXT);
CREATE TABLE devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, address TEXT, family TEXT, family_id TEXT, matter_id TEXT,
    place TEXT, description TEXT, type TEXT, usage TEXT, mac TEXT, on_map TEXT
);
`;

// catalogo: LAMP e SOCKET (per uso) accettano SWITCH e POWER_METER, ENERGY_METER (per tipo) accetta POWER_METER.
// Il dispositivo 1 è una lampada in Cucina, il 2 un misuratore usato come lampada, in Cucina e in Studio,
// il 3 un nodo Matter nativo senza stanza
const DATA = `
INSERT INTO category_devices(id, name) VALUES ('ACTUATOR', 'Attuatore'), ('SENSOR', 'Sensore');
INSERT INTO devices_types(id, name, category) VALUES
    ('SWITCH', 'Interruttore', 'ACTUATOR'), ('POWER_METER', 'Misuratore', 'SENSOR'), ('ENERGY_METER', 'Contatore', 'SENSOR');
INSERT INTO devices_usages(id, name) VALUES ('LAMP', 'Lampada'), ('SOCKET', 'Presa');
INSERT INTO devices(id, name, type, usage) VALUES
    (1, 'Luce cucina', 'SWITCH', 'LAMP'), (2, 'Contatore', 'POWER_METER', 'LAMP'), (3, 'Luce sala', 'SWITCH', 'LAMP');
INSERT INTO device_hardware(id, family, integration, external_id) VALUES
    (1, 'shelly', 'shelly', 'shelly-1'), (2, 'shelly', 'shelly', 'shelly-2'), (3, 'matter', 'matter', '42');
INSERT INTO device_hardware_bindings(device, hardware, component) VALUES (1, 1, 'switch:0'), (2, 2, 'relay0'), (3, 3, NULL);
INSERT INTO device_channels(id, device, position, channel_key, kind, value_type, writable) VALUES
    (1, 1, 0, 'output', 'STATE', 'BOOLEAN', 1), (2, 2, 0, 'power', 'MEASUREMENT', 'NUMBER', 0), (3, 3, 0, 'output', 'STATE', 'BOOLEAN', 1);
INSERT INTO zones(id, name, device_list) VALUES (1, 'Cucina', '1,2'), (2, 'Bagno', ''), (3, 'Studio', '2');
`;

// copia in cache: lo stato runtime (status) deve restare dopo la modifica
const cachedDevice = (id: number, typeID: string): DeviceType => ({
	id,
	family: 'shelly',
	name: `Device ${id}`,
	type: {id: typeID, name: typeID, description: ''},
	catalogItemId: 'LAMP',
	where: [],
	channel: ['output'],
	status: [true],
	lastTime: [1000]
} as unknown as DeviceType);

// il body della PWA: il DeviceType con nome, stanze, voce di catalogo e tipo scelti
const body = (name: string, roomIDs: number[], catalogItemId: string, typeID: string): DeviceType => ({
	name,
	catalogItemId,
	type: {id: typeID, name: '', description: ''},
	where: roomIDs.map((id: number) => ({id, name: '', picture: '', device_list: ''}))
} as unknown as DeviceType);

const loadDatabase = () => import('../../../services/database');
const loadService = () => import('../device.service');
const loadMatterAdapter = () => import('../matter/matter.adapter');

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
		.then(([database]) => database.executeScriptToDb(DATA))
		.then(() => replaceDeviceCache(
			[cachedDevice(1, 'SWITCH'), cachedDevice(2, 'POWER_METER'), cachedDevice(3, 'SWITCH')]
				.map((device: DeviceType) => ({device, mqttDeviceId: `mqtt-${ device.id }`}))
		))
));

after(() => {
	clearDeviceCache();
	rmSync(testDirectory, {recursive: true, force: true});
});

test('editDevice rifiuta id, nome, tipo e voce di catalogo non validi, senza scrivere nulla', () => (
	loadService()
		.then(service => Promise.all([
			assert.rejects(service.editDevice('abc', body('Luce', [1], 'LAMP', 'SWITCH')), /non valido/),
			assert.rejects(service.editDevice(1, body('  ', [1], 'LAMP', 'SWITCH')), /non valido/),
			assert.rejects(service.editDevice(1, body('Luce', [1], 'LAMP', 'POWER_METER')), /non ancora supportato/),
			assert.rejects(service.editDevice(1, body('Luce', [1], 'FAN', 'SWITCH')), /non valido/),
			assert.rejects(service.editDevice(1, body('Luce', [1], 'ENERGY_METER', 'SWITCH')), /non è compatibile/),
			assert.rejects(service.editDevice(99, body('Luce', [1], 'LAMP', 'SWITCH')), /non trovato/)
		]))
		.then(() => Promise.all([
			column(`SELECT name || ':' || usage FROM devices ORDER BY id`),
			column('SELECT device_list FROM zones ORDER BY id')
		]))
		.then(([devices, rooms]) => {
			assert.deepEqual(devices, ['Luce cucina:LAMP', 'Contatore:LAMP', 'Luce sala:LAMP']);
			assert.deepEqual(rooms, ['1,2', '', '2']);
		})
));

test('editDevice cambia nome, stanza e uso; lo stato della cache resta', () => (
	loadService()
		// la PWA manda anche «Nessuna Stanza» (-1) e doppioni: contano una volta sola gli id positivi
		.then(service => service.editDevice(1, body('Presa cucina', [2, 2, -1], 'SOCKET', 'SWITCH')))
		.then((device: DeviceType) => {
			assert.equal(device.name, 'Presa cucina');
			assert.equal(device.catalogItemId, 'SOCKET');
			assert.deepEqual(device.where.map((room: ZoneType) => room.id), [2]);
			assert.deepEqual(device.status, [true]);
			assert.equal(getDeviceFromCache(1)?.name, 'Presa cucina');
			return Promise.all([
				column(`SELECT name || ':' || usage FROM devices WHERE id = 1`),
				column('SELECT device_list FROM zones ORDER BY id')
			]);
		})
		.then(([devices, rooms]) => {
			assert.deepEqual(devices, ['Presa cucina:SOCKET']);
			assert.deepEqual(rooms, ['2', '1', '2']);
		})
));

test('editDevice con una voce per tipo lascia l\'uso NULL; senza stanze toglie il dispositivo da tutte', () => (
	loadService()
		.then(service => service.editDevice(2, body('Contatore', [], 'ENERGY_METER', 'POWER_METER')))
		.then((device: DeviceType) => {
			assert.equal(device.catalogItemId, 'ENERGY_METER');
			assert.deepEqual(device.where, []);
			return Promise.all([
				column('SELECT usage FROM devices WHERE id = 2'),
				column('SELECT device_list FROM zones ORDER BY id')
			]);
		})
		.then(([usages, rooms]) => {
			assert.deepEqual(usages, [null]);
			assert.deepEqual(rooms, ['', '1', '']);
		})
));

test('refreshDeviceStatus non riporta in cache il nome di prima se la modifica arriva durante la lettura', () => (
	Promise.all([loadService(), loadMatterAdapter()])
		.then(([service, matter]) => {
			
			let originalNodeStatus = matter.matterAdapter.nodeStatus;
			
			// il controller risponde dopo che la modifica è stata salvata, e con un errore: readMatterDevice
			// restituisce il dispositivo letto all'inizio della rilettura, con il nome vecchio e availability ERROR
			matter.matterAdapter.nodeStatus = () => (
				service.editDevice(3, body('Presa sala', [], 'SOCKET', 'SWITCH'))
					.then(() => Promise.reject(new Error('controller Matter non avviato nel test')))
			);
			
			return Promise.all([matter, originalNodeStatus, service.refreshDeviceStatus(3)]);
		})
		.then(([matter, originalNodeStatus, device]) => {
			matter.matterAdapter.nodeStatus = originalNodeStatus;
			assert.equal(device.availability, 'ERROR');
			assert.equal(device.name, 'Presa sala');
			assert.equal(device.catalogItemId, 'SOCKET');
			assert.equal(getDeviceFromCache(3)?.name, 'Presa sala');
		})
));
