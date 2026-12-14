import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';
import {getDeviceFromCache, getDevicesByMqttId} from '../device.cache';
import {DeviceCatalogItem, DeviceType} from '../device.model';
import {ENSURE_DEVICE_PERSISTENCE_SQL} from '../device.sql';
// utils importa solo moment: non apre il database prima del percorso temporaneo
import {log} from '../../../utils/utils';

// services/database apre il database già all'import: percorso temporaneo prima di caricare il service
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-shelly-register-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

// configurazione MQTT che il Core scrive sullo Shelly (valori finti, lo Shelly è simulato)
process.env.LIPARIOS_MQTT_ADVERTISED_HOST = '192.168.1.2';
process.env.LIPARIOS_MQTT_PORT = '1883';
process.env.LIPARIOS_SHELLY_MQTT_BASE_TOPIC = 'liparios';
process.env.LIPARIOS_SHELLY_MQTT_USERNAME = 'shelly-test';
process.env.LIPARIOS_SHELLY_MQTT_PASSWORD = 'shelly-test';

// tassonomia minima, con le icone del catalogo che legge l'elenco dei dispositivi; hardware, binding e canali da
// ensure-device-persistence.sql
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
INSERT INTO category_devices(id, name) VALUES ('ACTUATOR', 'Attuatore');
INSERT INTO devices_types(id, name, category) VALUES ('SWITCH', 'Interruttore', 'ACTUATOR');
INSERT INTO devices_usages(id, name) VALUES ('LAMP', 'Lampada');
`;

const CATALOG_ITEM: DeviceCatalogItem = {
	id: 'LAMP',
	name: 'Lampada',
	svgIcon: null,
	emojIcon: null,
	imgIcon: null,
	description: null,
	source: 'USAGE',
	usage: 'LAMP',
	compatibleTypes: ['SWITCH']
};

// il DeviceType che arriva dalla PWA dopo la ricerca: modello, id e generazione già noti
const NEW_DEVICE = {
	name: 'Luce studio',
	family: 'shelly',
	ip: '192.168.1.38',
	mac: 'AA:BB:CC:DD:EE:01',
	model: 'S3SW-001X16EU',
	catalogItemId: 'LAMP',
	type: {id: 'SWITCH', name: '', description: ''},
	where: [],
	channel: [],
	status: [],
	lastTime: [],
	hardware: {id: 'shelly1gen3-aabbccddee01', gen: 3}
} as unknown as DeviceType;

const originalFetch = globalThis.fetch;

const loadDatabase = () => import('../../../services/database');
const loadShellyService = () => import('../shelly/shelly.service');
const loadController = () => import('../device.controller');

// chiama un controller con una risposta Express finta; la Promise si chiude con codice e body inviati, oppure con
// codice 500 e l'errore se il controller lo passa a next
const callController = (
	handler: (request: any, response: any, next: any) => void,
	params: Record<string, string>
): Promise<{statusCode: number; body: any}> => (
	new Promise((resolve: (result: {statusCode: number; body: any}) => void) => {
		let result: {statusCode: number; body: any} = {statusCode: 200, body: null};
		let response: any = {
			status: (code: number) => {
				result.statusCode = code;
				return response;
			},
			json: (body: unknown) => {
				result.body = body;
				resolve(result);
				return response;
			}
		};
		handler({params, query: {}}, response, (error: unknown) => resolve({statusCode: 500, body: error}));
	})
);

// risposta JSON dello Shelly finto
const shellyResponse = (body: unknown): Promise<Response> => (
	Promise.resolve(new Response(JSON.stringify(body), {status: 200}))
);

before(() => (
	loadDatabase()
		.then(database => Promise.all([database, database.executeScriptToDb(SCHEMA)]))
		.then(([database]) => database.executeScriptToDb(readFileSync(path.resolve(ENSURE_DEVICE_PERSISTENCE_SQL), 'utf8')))
));

after(() => {
	globalThis.fetch = originalFetch;
	rmSync(testDirectory, {recursive: true, force: true});
});

test('la registrazione si chiude con il dispositivo salvato anche se il riavvio per MQTT non risponde', () => {
	let methods: string[] = [];
	globalThis.fetch = ((input: string | URL | Request) => {
		let method: string = String(input).replace('http://192.168.1.38/rpc/', '');
		methods.push(method);

		if( method === 'Switch.GetConfig?id=0' ) {
			return shellyResponse({id: 0, in_mode: 'momentary'});
		}
		if( method === 'Switch.GetStatus?id=0' ) {
			return shellyResponse({id: 0, output: true});
		}
		if( method === 'MQTT.SetConfig' ) {
			return shellyResponse({restart_required: true});
		}
		if( method === 'Shelly.Reboot' ) {
			return Promise.reject(new Error('timeout simulato del riavvio'));
		}

		// ogni altra funzione manca sul modello, come nella lettura completa vera
		return Promise.resolve(new Response('{}', {status: 404}));
	}) as typeof fetch;

	return (
		loadShellyService()
			.then(shellyService => shellyService.addNewShellyDevice({...NEW_DEVICE}, CATALOG_ITEM))
			.then((device: DeviceType) => Promise.all([
				device,
				loadDatabase().then(database => database.readFromDb('SELECT external_id AS externalID FROM device_hardware'))
			]))
			.then(([device, hardwareRows]: [DeviceType, any[]]) => {

				assert.ok(methods.includes('Shelly.Reboot'));
				assert.equal(device.id, 1);
				assert.deepEqual(hardwareRows, [{externalID: 'shelly1gen3-aabbccddee01'}]);
				// in cache con il suo id MQTT: i messaggi arrivano quando lo Shelly si collega al broker
				assert.equal(getDeviceFromCache(1)?.name, 'Luce studio');
				assert.deepEqual(
					getDevicesByMqttId('shelly1gen3-aabbccddee01')
						.map((cached: DeviceType) => cached.id),
					[1]
				);
			})
	);
});

test('la lista (GET /devices) non porta configurazione e stato dello Shelly, il dettaglio (GET /device/:id) sì', () => (
	loadController()
		.then((controller) => Promise.all([
			callController(controller.getDevices, {}),
			callController(controller.getDeviceRequest, {id: '1'}),
			callController(controller.getDeviceRequest, {id: '99'})
		]))
		.then(([list, detail, missing]) => {

			assert.equal(list.body.length, 1);
			assert.equal(list.body[0].hardware.id, 'shelly1gen3-aabbccddee01');
			assert.equal(list.body[0].hardware.config, null);
			assert.equal(list.body[0].hardware.status, null);
			assert.deepEqual(list.body[0].status, [true]);

			assert.equal(detail.body.id, 1);
			assert.ok(!!detail.body.hardware.config);
			assert.ok(!!detail.body.hardware.status);
			// la lista è una copia: la cache tiene il dispositivo completo
			assert.ok(!!getDeviceFromCache(1)?.hardware.config);

			assert.equal(missing.statusCode, 404);
		})
		.catch((e: any) => {
			log('errore nel test shelly.register: lista e dettaglio del dispositivo');
			log(e);
			return Promise.reject(e);
		})
));
