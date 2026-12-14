import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path, {resolve} from 'node:path';
import test, {after, mock} from 'node:test';
import Database from 'better-sqlite3';
import {clearDeviceCache, refreshDeviceInCache} from '../device.cache';
import {DeviceType, SensorType} from '../device.model';
import {
	ADD_STORICAL_DEVICE_DATA_SQL,
	ENSURE_DEVICE_PERSISTENCE_SQL,
	GET_LAST_STORICAL_DEVICE_DATA_SQL
} from '../device.sql';
import {
	SEARCH_STORICAL_DATA_BY_DEVICE,
	SEARCH_STORICAL_MEASURE_AVERAGE_BY_DEVICE,
	SEARCH_STORICAL_MEASURE_BY_DEVICE
} from '../../storical/storical.sql';

// services/database apre il database già all'import: percorso temporaneo prima di caricare repository e storico
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-device-storical-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

after(() => rmSync(testDirectory, {recursive: true, force: true}));

const loadModules = () => Promise.all([
	import('../device.repository'),
	import('../device.storical'),
	import('../device.message')
]);

// come loadQuery, lo script arriva al database su una sola riga
const flatSql = (queryPath: string): string => (
	readFileSync(resolve(queryPath), 'utf8').replace(/\s+/g, ' ').trim()
);

// Shelly H&T Gen1 «HT Cabina Armadio» (dispositivo 9) e Shelly EM Gen1 (dispositivo 10) del DB di sviluppo
const htChannels = [
	{position: 0, channelKey: 'temperature', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: '°C', readable: true, writable: false, vendorComponent: 'sensor', vendorProperty: 'temperature'},
	{position: 1, channelKey: 'humidity', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: '%', readable: true, writable: false, vendorComponent: 'sensor', vendorProperty: 'humidity'},
	{position: 2, channelKey: 'battery', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: '%', readable: true, writable: false, vendorComponent: 'sensor', vendorProperty: 'battery'}
];

const emChannels = [
	{position: 0, channelKey: 'output', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, writable: true, vendorComponent: 'relay0', vendorProperty: 'output'},
	{position: 1, channelKey: 'power_0', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: 'W', readable: true, writable: false, vendorComponent: 'emeter0', vendorProperty: 'power'}
];

const htDevice = (status: DeviceType['status'], lastTime: DeviceType['lastTime']): SensorType => ({
	id: 9,
	family: 'shelly',
	hardware: {id: 'shellyht-3CCFC8', name: 'Shelly H&T', gen: '1', config: {}, status: {}},
	name: 'HT Cabina Armadio', availability: '',
	category: {id: 'SENSOR', name: '', description: ''},
	channel: ['temperature', 'humidity', 'battery'],
	status,
	lastTime,
	unit: ['°C', '%', '%'], value: [...status], minThreshold: [null, null, null], maxThreshold: [null, null, null]
} as unknown as SensorType);

const emDevice = (status: DeviceType['status'], lastTime: DeviceType['lastTime']): DeviceType => ({
	id: 10,
	family: 'shelly',
	hardware: {id: 'shellyem-48E729679B08', name: 'Shelly EM', gen: '1', config: {}, status: {}},
	name: 'Energia', availability: 'ONLINE',
	category: {id: 'SENSOR_ACTUATOR', name: '', description: ''},
	channel: ['output', 'power_0'],
	status,
	lastTime
} as unknown as DeviceType);

// Shelly 1PM Mini Gen3 «Faretti soggiorno» (dispositivo 5): lo stato di switch:0 riporta in source l'origine
// dell'ultimo comando (HTTP_in, switch, SHC, ...)
const switchChannels = [
	{position: 0, channelKey: 'output', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, writable: true, vendorComponent: 'switch:0', vendorProperty: 'output'},
	{position: 1, channelKey: 'power', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: 'W', readable: true, writable: false, vendorComponent: 'switch:0', vendorProperty: 'apower'}
];

const switchDevice = (output: boolean, power: number, source: string, at: number): DeviceType => ({
	id: 5,
	family: 'shelly',
	hardware: {id: 'shelly1pmminig3-test', name: 'Shelly 1PM Mini Gen3', gen: '3', config: {}, status: {Switch: {id: 0, output, apower: power, source}}},
	name: 'Faretti soggiorno', availability: 'ONLINE',
	category: {id: 'ACTUATOR', name: '', description: ''},
	channel: ['output', 'power'],
	status: [output, power],
	lastTime: [at, at]
} as unknown as DeviceType);

const T0 = 1792735200000;

test('storico: le misure si scrivono ogni minuto anche uguali, i contatori in Wh ogni 5 minuti, gli stati solo al cambio', () => (
	loadModules().then(([, storical]) => {
		storical.clearStoricalWrites();

		let written = (device: DeviceType) => (
			storical.storicalRowsToWrite(device, emChannels as any)
				.map(row => row.channelKey +'='+ row.value)
		);

		// prima misura: si scrive tutto quello che ha un valore
		assert.deepEqual(written(emDevice([false, 65.9], [T0, T0])), ['output=false', 'power_0=65.9']);
		// un secondo dopo: la potenza aspetta il minuto, il relè cambiato si scrive subito
		assert.deepEqual(written(emDevice([true, 66.4], [T0 + 1000, T0 + 1000])), ['output=true']);
		// 10 secondi dopo la prima riga: la potenza aspetta ancora
		assert.deepEqual(written(emDevice([true, 66.4], [T0 + 10000, T0 + 10000])), []);
		// un minuto dopo la prima riga: la potenza si scrive anche se uguale, il relè uguale no
		assert.deepEqual(written(emDevice([true, 65.9], [T0 + 60000, T0 + 60000])), ['power_0=65.9']);
		// messaggio periodico con lo stesso stato del relè: nessuna riga
		assert.deepEqual(written(emDevice([true, 65.9], [T0 + 65000, T0 + 65000])), []);
		// valori assenti e istanti non validi non si scrivono
		assert.deepEqual(written(emDevice([null, 80], [null, 'mai'])), []);

		// contatore di energia in Wh: dopo un minuto aspetta, dopo 5 minuti dalla prima riga si scrive
		let energyChannels = [{...emChannels[1], channelKey: 'energy_0', unit: 'Wh', vendorProperty: 'energy'}];
		let writtenEnergy = (value: number, at: number) => (
			storical.storicalRowsToWrite({...emDevice([value], [at]), channel: ['energy_0']} as DeviceType, energyChannels as any)
				.map(row => row.channelKey +'='+ row.value)
		);
		assert.deepEqual(writtenEnergy(1000, T0), ['energy_0=1000']);
		assert.deepEqual(writtenEnergy(1001, T0 + 60000), []);
		assert.deepEqual(writtenEnergy(1002, T0 + 300000), ['energy_0=1002']);
	})
));

test('storico: il cambio di stato causato da uno slot del timer porta lo slot, solo con il valore atteso', () => (
	loadModules().then(([, storical]) => {
		storical.clearStoricalWrites();

		let rows = (output: boolean, at: number) => (
			storical.storicalRowsToWrite(emDevice([output, null], [at, null]), emChannels as any)
				.map(row => row.value +'@'+ row.timer)
		);

		assert.deepEqual(rows(false, T0), ['false@null']);
		// il timer (slot 21) accende: la riga del cambio porta lo slot e la causa si consuma
		storical.markStoricalCause(10, 'output', 'POWER:ON', {timer: 21, scenario: null}, T0 + 1000);
		assert.deepEqual(rows(true, T0 + 1500), ['true@21']);
		// spegnimento manuale subito dopo: nessuna causa
		assert.deepEqual(rows(false, T0 + 2000), ['false@null']);
		// causa con un valore diverso da quello ricevuto: non si usa
		storical.markStoricalCause(10, 'output', 'POWER:OFF', {timer: 22, scenario: null}, T0 + 3000);
		assert.deepEqual(rows(true, T0 + 3500), ['true@null']);
		// causa scaduta (oltre 15 secondi)
		storical.markStoricalCause(10, 'output', 'POWER:OFF', {timer: 23, scenario: null}, T0 + 4000);
		assert.deepEqual(rows(false, T0 + 4000 + storical.STORICAL_CAUSE_WAIT_MS + 1), ['false@null']);
		// comando non riuscito: act toglie la causa
		storical.markStoricalCause(10, 'output', 'POWER:ON', {timer: 24, scenario: null}, T0 + 30000);
		storical.clearStoricalCause(10, 'output');
		assert.deepEqual(rows(true, T0 + 30500), ['true@null']);
	})
));

test('storico: il cambio di stato porta l\'origine riportata dallo Shelly e il comando di LipariOS', () => (
	loadModules().then(([, storical]) => {
		storical.clearStoricalWrites();

		let rows = (device: DeviceType, channels: any) => (
			storical.storicalRowsToWrite(device, channels)
				.map(row => row.channelKey +'='+ row.value +' '+ row.origin +' '+ row.action +' '+ row.timer +'/'+ row.scenario)
		);

		// prima riga: lo stato porta l'origine e l'azione ricavata dal valore, la misura no
		assert.deepEqual(rows(switchDevice(false, 0, 'init', T0), switchChannels), [
			'output=false init POWER:OFF null/null',
			'power=0 null null null/null'
		]);
		// comando dalla rotta delle azioni (act senza timer né scenario): lo Shelly riporta HTTP_in
		storical.markStoricalCause(5, 'output', 'POWER:ON', {timer: null, scenario: null}, T0 + 1000);
		assert.deepEqual(rows(switchDevice(true, 0, 'HTTP_in', T0 + 1500), switchChannels), [
			'output=true HTTP_in POWER:ON null/null'
		]);
		// interruttore fisico: l'origine la dà lo Shelly, nessun comando di LipariOS, azione ricavata dal valore;
		// la potenza aspetta il minuto dalla prima riga
		assert.deepEqual(rows(switchDevice(false, 0, 'switch', T0 + 20000), switchChannels), [
			'output=false switch POWER:OFF null/null'
		]);
		// timer di LipariOS: slot e comando; un minuto dopo la prima riga anche la potenza
		storical.markStoricalCause(5, 'output', 'POWER:ON', {timer: 21, scenario: null}, T0 + 60000);
		assert.deepEqual(rows(switchDevice(true, 0, 'HTTP_in', T0 + 60500), switchChannels), [
			'output=true HTTP_in POWER:ON 21/null',
			'power=0 null null null/null'
		]);
		// Shelly di prima generazione: lo stato non ha l'origine, il comando dello scenario resta
		storical.markStoricalCause(10, 'output', 'POWER:ON', {timer: null, scenario: 3}, T0 + 40000);
		assert.deepEqual(rows(emDevice([true, null], [T0 + 40500, null]), emChannels), [
			'output=true null POWER:ON null/3'
		]);
	})
));

test('storico: senza comando di LipariOS l\'azione si ricava dal valore, solo per i dispositivi che accettano azioni', () => (
	loadModules().then(([, storical]) => {
		storical.clearStoricalWrites();

		let rows = (device: DeviceType, channels: any) => (
			storical.storicalRowsToWrite(device, channels)
				.map(row => row.channelKey +'='+ row.value +' '+ row.action)
		);

		// dimmer «Luce Bagno» (dispositivo 7) dall'app Shelly: accensione e luminosità
		let dimmerChannels = [
			{position: 0, channelKey: 'output', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, writable: true, vendorComponent: 'light:0', vendorProperty: 'output'},
			{position: 1, channelKey: 'brightness', kind: 'SETTING', valueType: 'NUMBER', unit: '%', readable: true, writable: true, vendorComponent: 'light:0', vendorProperty: 'brightness'}
		];
		let dimmer = {
			id: 7, family: 'shelly', name: 'Luce Bagno', availability: 'ONLINE',
			hardware: {id: 'shellydimmerg3-test', name: 'Shelly Dimmer Gen3', gen: '3', config: {}, status: {Light: {id: 0, output: true, brightness: 40, source: 'SHC'}}},
			category: {id: 'SENSOR_ACTUATOR', name: '', description: ''},
			channel: ['output', 'brightness'], status: [true, 40], lastTime: [T0, T0]
		} as unknown as DeviceType;
		assert.deepEqual(rows(dimmer, dimmerChannels), ['output=true POWER:ON', 'brightness=40 SET:40']);

		// «Sensore passaggio» (dispositivo 13, SENSOR): un passaggio rilevato non è un'azione
		let sensorChannels = [
			{position: 0, channelKey: 'input_0', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, writable: false, vendorComponent: 'input:0', vendorProperty: 'state'}
		];
		let sensor = {
			id: 13, family: 'shelly', name: 'Sensore passaggio', availability: 'ONLINE',
			hardware: {id: 'shellyplusi4-test', name: 'Shelly Plus i4', gen: '2', config: {}, status: {Input: {id: 0, state: true}}},
			category: {id: 'SENSOR', name: '', description: ''},
			channel: ['input_0'], status: [true], lastTime: [T0]
		} as unknown as DeviceType;
		assert.deepEqual(rows(sensor, sensorChannels), ['input_0=true null']);

		// valore testuale (modalità del climatizzatore Tuya, dispositivo 11): dal 13/11 act accetta SET:cold, quindi l'azione si
		// ricava anche dal testo
		let modeChannels = [
			{position: 0, channelKey: 'mode', kind: 'SETTING', valueType: 'STRING', unit: null, readable: true, writable: true, vendorComponent: null, vendorProperty: 'mode'}
		];
		let airConditioner = {
			id: 11, family: 'tuya', name: 'Climatizzatore', availability: 'ONLINE',
			hardware: {id: 'tuya-test', config: {}, status: {}},
			category: {id: 'SENSOR_ACTUATOR', name: '', description: ''},
			channel: ['mode'], status: ['cold'], lastTime: [T0]
		} as unknown as DeviceType;
		assert.deepEqual(rows(airConditioner, modeChannels), ['mode="cold" SET:cold']);
	})
));

test('storico: l\'origine arriva dal messaggio della coda Shelly, unito allo snapshot del dispositivo', () => (
	loadModules().then(([repository, storical, {applyDeviceQueueMessage}]) => {
		storical.clearStoricalWrites();
		clearDeviceCache();
		refreshDeviceInCache({
			...switchDevice(false, 0, 'init', T0),
			hardware: {id: 'shelly1pmminig3-test', name: 'Shelly 1PM Mini Gen3', gen: '3', config: {}, status: {}}
		} as unknown as DeviceType);
		mock.method(repository, 'getDeviceByPhysicalId', () => Promise.resolve([
			{id: 5, integration: 'shelly', generation: 3, model: 'S3SW-001P8EU', channelsJson: JSON.stringify(switchChannels)}
		]));
		let writes = mock.method(repository, 'addStoricalDeviceData', () => Promise.resolve());

		return applyDeviceQueueMessage({
			kind: 'component-status', physicalId: 'shelly1pmminig3-test', component: 'switch:0',
			status: {id: 0, output: true, apower: 0, source: 'SHC'}, receivedAt: T0 + 1000
		})
			.then(() => {
				assert.equal(writes.mock.callCount(), 1);
				assert.deepEqual(
					(writes.mock.calls[0].arguments as any[])[0]
						.filter((row: any) => row.channelKey === 'output')
					,
					[{device: 5, channelKey: 'output', value: 'true', timestamp: T0 + 1000, timer: null, scenario: null, origin: 'SHC', action: 'POWER:ON'}]
				);
			})
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

test('storico: l\'H&T che dorme scrive a ogni risveglio anche con le stesse misure', () => (
	loadModules().then(([, storical]) => {
		storical.clearStoricalWrites();

		let first = storical.storicalRowsToWrite(htDevice([21.5, 55, 100], [T0, T0, T0]), htChannels as any);
		let nextWakeUp = storical.storicalRowsToWrite(htDevice([21.5, 55, 100], [T0 + 600000, T0 + 600000, T0 + 600000]), htChannels as any);

		assert.equal(first.length, 3);
		assert.deepEqual(nextWakeUp.map(row => row.timestamp), [T0 + 600000, T0 + 600000, T0 + 600000]);
	})
));

test('storico: all\'avvio l\'ultima riga di ogni canale torna in status, value e lastTime', () => (
	loadModules().then(([, storical]) => {
		storical.clearStoricalWrites();

		let restored = storical.applyStoricalDeviceData(htDevice([null, null, null], [null, null, null]), [
			{device: 9, channelKey: 'temperature', value: '21.5', timestamp: T0, timer: null, scenario: null, origin: null, action: null},
			{device: 9, channelKey: 'battery', value: '100', timestamp: T0 - 1000, timer: null, scenario: null, origin: null, action: null},
			{device: 10, channelKey: 'power_0', value: '65.9', timestamp: T0, timer: null, scenario: null, origin: null, action: null},
			{device: 9, channelKey: 'canale_rimosso', value: '1', timestamp: T0, timer: null, scenario: null, origin: null, action: null}
		]) as SensorType;

		assert.deepEqual(restored.status, [21.5, null, 100]);
		assert.deepEqual(restored.value, [21.5, null, 100]);
		assert.deepEqual(restored.lastTime, [T0, null, T0 - 1000]);

		// la memoria delle scritture riparte dallo storico: un secondo dopo la misura non si riscrive
		assert.deepEqual(
			storical.storicalRowsToWrite(htDevice([21.5, null, 100], [T0 + 1000, null, T0 + 1000]), htChannels as any),
			[]
		);
	})
));

test('storico: un messaggio della coda scrive i canali aggiornati, un errore di scrittura non ferma la cache', () => (
	loadModules().then(([repository, storical, {applyDeviceQueueMessage}]) => {
		storical.clearStoricalWrites();
		clearDeviceCache();
		refreshDeviceInCache(htDevice([null, null, null], [null, null, null]));
		mock.method(repository, 'getDeviceByPhysicalId', () => Promise.resolve([
			{id: 9, integration: 'shelly', generation: 1, model: 'SHHT-1', channelsJson: JSON.stringify(htChannels)}
		]));
		let writes = mock.method(repository, 'addStoricalDeviceData', () => Promise.reject(new Error('database non disponibile')));

		return applyDeviceQueueMessage({
			kind: 'component-status', physicalId: 'shellyht-3CCFC8', component: 'sensor', status: {temperature: 21.5}, receivedAt: T0
		})
			.then((devices: DeviceType[]) => {
				assert.equal(devices.length, 1);
				assert.equal(writes.mock.callCount(), 1);
				assert.deepEqual(writes.mock.calls[0].arguments[0], [
					{device: 9, channelKey: 'temperature', value: '21.5', timestamp: T0, timer: null, scenario: null, origin: null, action: null}
				]);
			})
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

test('storico: SQL su database temporaneo, ultima riga per canale e righe conservate quando si elimina il dispositivo', () => {
	const database = new Database(':memory:');

	try {
		database.exec(`
			PRAGMA foreign_keys = ON;
			CREATE TABLE devices_types (id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, description TEXT);
			CREATE TABLE devices_usages (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT);
			CREATE TABLE devices (
				id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, address TEXT, family TEXT, family_id TEXT, matter_id TEXT,
				place TEXT, description TEXT, type TEXT, usage TEXT, mac TEXT, on_map TEXT
			);
		`);
		database.exec(flatSql(ENSURE_DEVICE_PERSISTENCE_SQL));
		database.exec(`
			INSERT INTO devices(id, name) VALUES(9, 'HT Cabina Armadio');
			INSERT INTO device_channels(device, position, channel_key, kind, value_type) VALUES
				(9, 0, 'temperature', 'MEASUREMENT', 'NUMBER'),
				(9, 1, 'humidity', 'MEASUREMENT', 'NUMBER');
		`);

		let insert = database.prepare(flatSql(ADD_STORICAL_DEVICE_DATA_SQL));
		[
			{device: 9, channelKey: 'temperature', value: '21.5', timestamp: T0, timer: null, scenario: null, origin: null, action: null},
			{device: 9, channelKey: 'temperature', value: '22', timestamp: T0 + 600000, timer: 21, scenario: null, origin: 'HTTP_in', action: 'SET:22'},
			{device: 9, channelKey: 'humidity', value: '55', timestamp: T0, timer: null, scenario: 3, origin: 'switch', action: null},
			{device: 9, channelKey: 'canale_rimosso', value: '1', timestamp: T0, timer: null, scenario: null, origin: null, action: null}
		]
			.forEach((row: any) => insert.run(row))
		;

		assert.deepEqual(
			database.prepare(flatSql(GET_LAST_STORICAL_DEVICE_DATA_SQL)).all(),
			[
				{device: 9, channelKey: 'temperature', value: '22', timestamp: T0 + 600000, timer: 21, scenario: null, origin: 'HTTP_in', action: 'SET:22'},
				{device: 9, channelKey: 'humidity', value: '55', timestamp: T0, timer: null, scenario: 3, origin: 'switch', action: null}
			]
		);
		assert.deepEqual(database.pragma('foreign_key_check'), []);
		assert.equal((database.pragma('integrity_check') as any[])[0].integrity_check, 'ok');

		// eliminato il dispositivo spariscono i canali, non lo storico (Vito, 12/11): le tre righe restano con i loro id
		// e non rientrano nell'ultima riga per canale, che parte dai canali esistenti
		database.exec('DELETE FROM devices WHERE id = 9;');
		assert.equal((database.prepare('SELECT count(*) AS total FROM device_channels').get() as any).total, 0);
		assert.equal((database.prepare('SELECT count(*) AS total FROM storical_device_data WHERE device = 9').get() as any).total, 3);
		assert.deepEqual(database.prepare(flatSql(GET_LAST_STORICAL_DEVICE_DATA_SQL)).all(), []);
		assert.deepEqual(database.pragma('foreign_key_check'), []);
	}
	finally {
		database.close();
	}
});


test('storico: valore atteso dopo l\'azione, anche per le impostazioni a valori fissi', () => (
	loadModules().then(([, storical]) => {
		assert.equal(storical.expectedActionValue('POWER:ON'), 'true');
		assert.equal(storical.expectedActionValue('SET:26'), '26');
		assert.equal(storical.expectedActionValue('SET:cold'), '"cold"');
		assert.equal(storical.expectedActionValue('SET:'), null);
		assert.equal(storical.expectedActionValue('TOGGLE'), null);
	})
));


test('storico: le pagine di eventi e misure si leggono per canale, anche quando pagesize non si divide fra i canali', () => {
	const database = new Database(':memory:');

	try {
		database.exec(`
			CREATE TABLE devices (
				id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, address TEXT, family TEXT, family_id TEXT, matter_id TEXT,
				place TEXT, description TEXT, type TEXT, usage TEXT, mac TEXT, on_map TEXT
			);
		`);
		database.exec(flatSql(ENSURE_DEVICE_PERSISTENCE_SQL));
		database.exec(`
			INSERT INTO devices(id, name, type) VALUES(11, 'Climatizzatore', 'SENSING_AIR_CONDITIONER'), (14, 'Tapparella', 'METERED_RELAY_CURTAIN');
			INSERT INTO device_channels(device, position, channel_key, kind, value_type) VALUES
				(11, 0, 'output', 'STATE', 'BOOLEAN'),
				(11, 1, 'mode', 'SETTING', 'STRING'),
				(11, 2, 'fan', 'SETTING', 'STRING'),
				(11, 3, 'temperature', 'MEASUREMENT', 'NUMBER'),
				(14, 0, 'open', 'STATE', 'BOOLEAN');
		`);

		let insert = database.prepare(flatSql(ADD_STORICAL_DEVICE_DATA_SQL));
		[0, 1, 2, 3, 4]
			.forEach((minute: number) => {
				['output', 'mode', 'fan', 'temperature']
					.forEach((channelKey: string) => insert.run({device: 11, channelKey, value: ''+ minute, timestamp: T0 + minute * 60000, timer: null, scenario: null, origin: null, action: null}));
				insert.run({device: 14, channelKey: 'open', value: (minute % 2 === 0) ? 'true' : 'false', timestamp: T0 + minute * 60000, timer: null, scenario: null, origin: null, action: null});
			})
		;

		// come nel Core: i numeri arrivano a better-sqlite3 come li manda il controller
		let search = (sqlPath: string, device: number, pagesize: number, pagenumber: number): string[] => (
			database.prepare(flatSql(sqlPath))
				.all({device, pagesize, pagenumber, from: T0, to: T0 + 3600000, relayCurtainTypes: JSON.stringify(['METERED_RELAY_CURTAIN'])})
				.map((row: any) => row.channel_key +'='+ row.value)
		);

		// 10 righe fra 3 canali: 3 per canale, dalla più recente; la seconda pagina riparte da lì
		assert.deepEqual(search(SEARCH_STORICAL_DATA_BY_DEVICE, 11, 10, 1), ['fan=4', 'fan=3', 'fan=2', 'mode=4', 'mode=3', 'mode=2', 'output=4', 'output=3', 'output=2']);
		assert.deepEqual(search(SEARCH_STORICAL_DATA_BY_DEVICE, 11, 10, 2), ['fan=1', 'fan=0', 'mode=1', 'mode=0', 'output=1', 'output=0']);
		// misure: un solo canale, tutte e 10 per lui
		assert.deepEqual(search(SEARCH_STORICAL_MEASURE_BY_DEVICE, 11, 10, 1), ['temperature=4', 'temperature=3', 'temperature=2', 'temperature=1', 'temperature=0']);
		// tapparella tramite relè: solo gli impulsi
		assert.deepEqual(search(SEARCH_STORICAL_DATA_BY_DEVICE, 14, 10, 1), ['open=true', 'open=true', 'open=true']);
	}
	finally {
		database.close();
	}
});


test('storico: con un range le misure arrivano come medie a fasce di tempo, con inf dalla misura più vecchia', () => {
	const database = new Database(':memory:');

	try {
		database.exec(`
			CREATE TABLE devices (
				id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, address TEXT, family TEXT, family_id TEXT, matter_id TEXT,
				place TEXT, description TEXT, type TEXT, usage TEXT, mac TEXT, on_map TEXT
			);
		`);
		database.exec(flatSql(ENSURE_DEVICE_PERSISTENCE_SQL));
		database.exec(`
			INSERT INTO devices(id, name) VALUES(10, 'Energia');
			INSERT INTO device_channels(device, position, channel_key, kind, value_type, unit) VALUES
				(10, 0, 'output', 'STATE', 'BOOLEAN', NULL),
				(10, 1, 'power_0', 'MEASUREMENT', 'NUMBER', 'W');
		`);

		// una misura al minuto per 10 minuti, con il valore del minuto; lo stato non entra nelle medie
		let insert = database.prepare(flatSql(ADD_STORICAL_DEVICE_DATA_SQL));
		[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
			.forEach((minute: number) => {
				insert.run({device: 10, channelKey: 'power_0', value: ''+ minute, timestamp: T0 + minute * 60000, timer: null, scenario: null, origin: null, action: null});
				insert.run({device: 10, channelKey: 'output', value: 'true', timestamp: T0 + minute * 60000, timer: null, scenario: null, origin: null, action: null});
			})
		;

		// come nel service: from e to in millisecondi, points fasce; i parametri in più non entrano nella query
		let average = (from: number, points: number): string[] => (
			database.prepare(flatSql(SEARCH_STORICAL_MEASURE_AVERAGE_BY_DEVICE))
				.all({device: 10, from, to: T0 + 599999, points, pagesize: 100, pagenumber: 1, range: '24h'})
				.map((row: any) => row.channel_key +'='+ row.value +'@'+ ((row.timestamp - T0) / 60000))
		);

		// 'inf' (from 0): il range parte dalla prima misura, 5 fasce da 2 minuti con la media e l'ultimo minuto
		assert.deepEqual(average(0, 5), ['power_0=0.5@1', 'power_0=2.5@3', 'power_0=4.5@5', 'power_0=6.5@7', 'power_0=8.5@9']);
		// accanto alla media, il minimo e il massimo veri di ogni fascia
		assert.deepEqual(
			database.prepare(flatSql(SEARCH_STORICAL_MEASURE_AVERAGE_BY_DEVICE))
				.all({device: 10, from: 0, to: T0 + 599999, points: 5, pagesize: 100, pagenumber: 1, range: 'inf'})
				.map((row: any) => row.minimum +'…'+ row.maximum),
			['0.0…1.0', '2.0…3.0', '4.0…5.0', '6.0…7.0', '8.0…9.0']
		);
		// range dal minuto 6: solo le ultime 4 misure, una per fascia
		assert.deepEqual(average(T0 + 360000, 4), ['power_0=6.0@6', 'power_0=7.0@7', 'power_0=8.0@8', 'power_0=9.0@9']);
		// range dopo l'ultima misura: nessuna media
		assert.deepEqual(average(T0 + 600000, 5), []);
	}
	finally {
		database.close();
	}
});
