import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before, mock} from 'node:test';
import {clearDeviceCache, getDeviceFromCache, putDeviceInCache} from '../device.cache';
import {DeviceCategoryId, DeviceType} from '../device.model';

// services/database apre il database già all'import: percorso temporaneo prima di caricare il service.
// I dispositivi stanno in cache, quindi act non legge il database
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-device-action-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

const originalFetch = globalThis.fetch;

after(() => {
	mock.restoreAll();
	globalThis.fetch = originalFetch;
	clearDeviceCache();
	rmSync(testDirectory, {recursive: true, force: true});
});

const loadService = () => import('../device.service');
const loadRepository = () => import('../device.repository');

const device = (
	id: number,
	categoryId: DeviceCategoryId
): DeviceType => ({
	id,
	family: 'shelly',
	hardware: {id: `shelly-${id}`, name: `Hardware ${id}`, gen: 3, config: {}, status: {}},
	model: '',
	matter: {id: 0, mode: '', nodeID: 0, fabricID: 0, endpiontIDs: [], bridgeEndpiontIDs: []},
	name: `Device ${id}`,
	ip: '192.168.1.27',
	mac: '',
	where: [],
	onMap: '',
	description: '',
	signalStatus: 0,
	cloud: '',
	firmware: '',
	updateAvailability: {},
	productName: '',
	hostName: '',
	availability: '',
	catalogItemId: '',
	type: {id: '', name: '', description: ''},
	category: {id: categoryId, name: '', description: ''},
	svgIcon: '',
	emoj: '',
	imgIcon: '',
	picture: '',
	channel: [],
	status: [],
	lastTime: [],
	battery: null
});

// riga del database ridotta ai soli canali: è l'unica parte che serve per tradurre la chiave nel componente
const shellyRow = {
	channelsJson: JSON.stringify([
		{position: 0, channelKey: 'output', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, vendorComponent: 'switch:0', vendorProperty: 'output', minValueJson: null, maxValueJson: null}
	])
};

// dimmer Shelly: uscita e luminosità sul componente light:0
const shellyDimmerRow = {
	channelsJson: JSON.stringify([
		{position: 0, channelKey: 'output', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, vendorComponent: 'light:0', vendorProperty: 'output', minValueJson: null, maxValueJson: null},
		{position: 1, channelKey: 'brightness', kind: 'SETTING', valueType: 'NUMBER', unit: '%', readable: true, vendorComponent: 'light:0', vendorProperty: 'brightness', minValueJson: '0', maxValueJson: '100'}
	])
};

// Shelly EM di prima generazione: uscita sul relè relay0
const shellyGen1RelayRow = {
	channelsJson: JSON.stringify([
		{position: 0, channelKey: 'output', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, vendorComponent: 'relay0', vendorProperty: 'output', minValueJson: null, maxValueJson: null}
	])
};

// la traduzione della chiave legge la riga del dispositivo: qui è simulata (il 3 è il dimmer, il 4 lo Shelly EM)
const rowsByDeviceID: Record<number, unknown> = {3: shellyDimmerRow, 4: shellyGen1RelayRow};

before(() => (
	loadRepository()
		.then((repository) => {
			mock.method(repository, 'getDeviceRowById', (id: number | string) => Promise.resolve(
				rowsByDeviceID[parseInt(''+ id)] ?? shellyRow
			));
		})
));

const mockFetch = (urls: string[]) => {
	globalThis.fetch = ((input: string | URL | Request) => {
		urls.push(String(input));
		return Promise.resolve(new Response(JSON.stringify({was_on: false}), {status: 200}));
	}) as typeof fetch;
};

test('act su uno Shelly attuatore in cache chiama Switch.Set sul componente del canale output', () => {
	const urls: string[] = [];
	clearDeviceCache();
	putDeviceInCache('shelly-1', device(1, 'ACTUATOR'));
	mockFetch(urls);

	return (
		loadService()
			.then(({act}) => act(1, 'output', 'POWER:ON'))
			.then((result: any) => {
				assert.deepEqual(result, {was_on: false});
				assert.deepEqual(urls, ['http://192.168.1.27/rpc/Switch.Set?id=0&on=true']);
			})
	);
});

test('act rifiuta sensori, azioni non gestite e nomi del vendor senza chiamare il dispositivo', () => {
	const urls: string[] = [];
	clearDeviceCache();
	putDeviceInCache('shelly-1', device(1, 'ACTUATOR'));
	putDeviceInCache('shelly-2', device(2, 'SENSOR'));
	mockFetch(urls);

	return (
		loadService()
			.then(({act}) => Promise.all([
				assert.rejects(act(2, 'output', 'POWER:ON'), /non compatibile con le azioni/),
				assert.rejects(act(1, 'output', 'SET:25'), /non gestita/),
				assert.rejects(act(1, 'switch:0', 'POWER:ON'), /Canale switch:0 non valido/)
			]))
			.then(() => assert.deepEqual(urls, []))
	);
});

test('act traduce la chiave del canale (output) nel componente Shelly (switch:0)', () => {
	const urls: string[] = [];
	clearDeviceCache();
	putDeviceInCache('shelly-1', device(1, 'ACTUATOR'));
	mockFetch(urls);

	return (
		loadService()
			.then(({act}) => Promise.all([
				act(1, 'output', 'POWER:OFF'),
				assert.rejects(act(1, 'temperature', 'POWER:ON'), /Canale temperature non valido/)
			]))
			.then(() => assert.deepEqual(urls, ['http://192.168.1.27/rpc/Switch.Set?id=0&on=false']))
	);
});

test('act sul dimmer Shelly: POWER e SET:<percentuale> con Light.Set sul componente light:0', () => {
	const calls: string[] = [];
	clearDeviceCache();
	putDeviceInCache('shelly-3', device(3, 'SENSOR_ACTUATOR'));
	globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
		calls.push(String(input) + ' ' + String(init?.body ?? ''));
		return Promise.resolve(new Response(JSON.stringify({id: 1, result: {was_on: true}}), {status: 200}));
	}) as typeof fetch;

	return (
		loadService()
			.then(({act}) => (
				act(3, 'output', 'POWER:ON')
					.then(() => act(3, 'brightness', 'SET:40'))
					.then(() => act(3, 'brightness', 'SET:0'))
					.then(() => Promise.all([
						assert.rejects(act(3, 'brightness', 'SET:150'), /Luminosità non valida: 150/),
						assert.rejects(act(3, 'brightness', 'SET:metà'), /Luminosità non valida/),
						assert.rejects(act(3, 'output', 'SET:40'), /non gestita/)
					]))
			))
			.then(() => {
				assert.equal(calls.length, 3);
				assert.ok(calls.every((call: string) => call.indexOf('192.168.1.27') !== -1 && call.indexOf('Light.Set') !== -1));
				assert.match(calls[0], /"id":0,"on":true\}/);
				assert.match(calls[1], /"id":0,"on":true,"brightness":40\}/);
				assert.match(calls[2], /"id":0,"on":false\}/);
			})
	);
});

test('act sul dimmer Shelly: SET sulla luminosità porta la causa anche sul canale output, tolta se il comando fallisce', () => {
	clearDeviceCache();
	putDeviceInCache('shelly-3', {...device(3, 'SENSOR_ACTUATOR'), channel: ['output', 'brightness'], status: [false, 100], lastTime: [0, 0]});
	globalThis.fetch = ((input: string | URL | Request) => (
		Promise.resolve(new Response(JSON.stringify({id: 1, result: {was_on: false}}), {status: 200}))
	)) as typeof fetch;

	// canali del dimmer come li passa la coda allo storico
	const dimmerChannels: any = [
		{position: 0, channelKey: 'output', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, vendorComponent: 'light:0', vendorProperty: 'output'},
		{position: 1, channelKey: 'brightness', kind: 'SETTING', valueType: 'NUMBER', unit: '%', readable: true, vendorComponent: 'light:0', vendorProperty: 'brightness'}
	];
	// dimmer acceso dal comando, come lo lascia in cache il messaggio dello Shelly
	const dimmerAt = (output: boolean, brightness: number, at: number): DeviceType => ({
		...device(3, 'SENSOR_ACTUATOR'), channel: ['output', 'brightness'], status: [output, brightness], lastTime: [at, at]
	});
	const rows = (storical: any, dimmer: DeviceType) => (
		storical.storicalRowsToWrite(dimmer, dimmerChannels)
			.map((row: any) => row.channelKey +'='+ row.value +' '+ row.action +' '+ row.timer +'/'+ row.scenario)
	);
	const now = Date.now();

	return (
		Promise.all([loadService(), import('../device.storical')])
			.then(([{act}, storical]) => {
				storical.clearStoricalWrites();
				storical.storicalRowsToWrite(dimmerAt(false, 100, now - 60000), dimmerChannels);

				return Promise.all([act, storical, act(3, 'brightness', 'SET:16', {timer: null, scenario: 28})]);
			})
			.then(([act, storical]) => {
				// scenario 28: luminosità al 16% e uscita accesa portano entrambe lo scenario
				assert.deepEqual(rows(storical, dimmerAt(true, 16, now + 500)), [
					'output=true POWER:ON null/28',
					'brightness=16 SET:16 null/28'
				]);

				return Promise.all([storical, act(3, 'output', 'POWER:OFF')]);
			})
			.then(([storical]) => {
				rows(storical, dimmerAt(false, 16, now + 1000));

				// comando rifiutato: nessuna causa resta in attesa sull'uscita
				return Promise.all([
					storical,
					loadService().then(({act}) => assert.rejects(act(3, 'brightness', 'SET:150', {timer: null, scenario: 29}), /Luminosità non valida/))
				]);
			})
			.then(([storical]) => {
				assert.deepEqual(rows(storical, dimmerAt(true, 16, now + 2000)), [
					'output=true POWER:ON null/null'
				]);
			})
	);
});

test('act sul relè di uno Shelly di prima generazione: POWER:ON con /relay/0?turn=on', () => {
	const urls: string[] = [];
	clearDeviceCache();
	putDeviceInCache('shelly-4', device(4, 'SENSOR_ACTUATOR'));
	mockFetch(urls);

	return (
		loadService()
			.then(({act}) => act(4, 'output', 'POWER:ON'))
			.then(() => assert.deepEqual(urls, ['http://192.168.1.27/relay/0?turn=on']))
	);
});

// lascia finire le Promise del comando (cache, canale, fetch simulata) prima di controllare le chiamate
const waitForCommand = () => (
	[1, 2, 3, 4, 5]
		.reduce((chain: Promise<void>) => chain.then(() => new Promise<void>((resolve) => setImmediate(resolve))), Promise.resolve())
);

// uscita output del dispositivo 1 con il valore indicato, come la lascia in cache il messaggio dello Shelly
const deviceWithOutput = (value: boolean | null): DeviceType => ({...device(1, 'ACTUATOR'), channel: ['output'], status: [value], lastTime: [0]});

test('scheduleAction: il comando parte dopo delay e il canale torna allo stato di prima dopo duration', () => {
	const urls: string[] = [];
	clearDeviceCache();
	putDeviceInCache('shelly-1', deviceWithOutput(false));
	mockFetch(urls);
	mock.timers.enable({apis: ['setTimeout']});

	return (
		loadService()
			.then(({scheduleAction}) => scheduleAction(1, 'output', 'POWER:ON;delay=30;duration=60'))
			.then((result: any) => {
				// con il ritardo si risponde subito, prima del comando
				assert.equal(result, null);
				assert.deepEqual(urls, []);
				mock.timers.tick(30000);
				return waitForCommand();
			})
			.then(() => {
				assert.deepEqual(urls, ['http://192.168.1.27/rpc/Switch.Set?id=0&on=true']);
				putDeviceInCache('shelly-1', deviceWithOutput(true));
				mock.timers.tick(60000);
				return waitForCommand();
			})
			.then(() => assert.deepEqual(urls, [
				'http://192.168.1.27/rpc/Switch.Set?id=0&on=true',
				'http://192.168.1.27/rpc/Switch.Set?id=0&on=false'
			]))
			.finally(() => mock.timers.reset())
	);
});

test('scheduleAction: niente ritorno se il canale è cambiato durante la durata o lo stato di prima non è noto', () => {
	const urls: string[] = [];
	clearDeviceCache();
	putDeviceInCache('shelly-1', deviceWithOutput(false));
	mockFetch(urls);
	mock.timers.enable({apis: ['setTimeout']});

	return (
		loadService()
			.then(({scheduleAction}) => (
				scheduleAction(1, 'output', 'POWER:ON;duration=60')
					.then(() => {
						// l'uscita è stata spenta a mano prima della fine della durata
						putDeviceInCache('shelly-1', deviceWithOutput(false));
						mock.timers.tick(60000);
						return waitForCommand();
					})
					.then(() => {
						assert.deepEqual(urls, ['http://192.168.1.27/rpc/Switch.Set?id=0&on=true']);
						putDeviceInCache('shelly-1', deviceWithOutput(null));
						return scheduleAction(1, 'output', 'POWER:ON;duration=60');
					})
			))
			.then(() => {
				putDeviceInCache('shelly-1', deviceWithOutput(true));
				mock.timers.tick(60000);
				return waitForCommand();
			})
			.then(() => assert.deepEqual(urls, [
				'http://192.168.1.27/rpc/Switch.Set?id=0&on=true',
				'http://192.168.1.27/rpc/Switch.Set?id=0&on=true'
			]))
			.finally(() => mock.timers.reset())
	);
});

test('scheduleAction: la durata di SET sulla luminosità di un dimmer spento riporta la luminosità e poi lo spegne', () => {
	const calls: string[] = [];
	clearDeviceCache();
	putDeviceInCache('shelly-3', {...device(3, 'SENSOR_ACTUATOR'), channel: ['output', 'brightness'], status: [false, 100], lastTime: [0, 0]});
	globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
		calls.push(String(init?.body ?? ''));
		return Promise.resolve(new Response(JSON.stringify({id: 1, result: {was_on: false}}), {status: 200}));
	}) as typeof fetch;
	mock.timers.enable({apis: ['setTimeout']});

	return (
		loadService()
			.then(({scheduleAction}) => scheduleAction(3, 'brightness', 'SET:16;duration=60'))
			.then(() => {
				// SET:16 accende anche l'uscita, come lo lascia in cache il messaggio dello Shelly
				putDeviceInCache('shelly-3', {...device(3, 'SENSOR_ACTUATOR'), channel: ['output', 'brightness'], status: [true, 16], lastTime: [1, 1]});
				mock.timers.tick(60000);
				return waitForCommand().then(() => waitForCommand());
			})
			.then(() => {
				assert.equal(calls.length, 3);
				assert.match(calls[0], /"id":0,"on":true,"brightness":16\}/);
				assert.match(calls[1], /"id":0,"on":true,"brightness":100\}/);
				assert.match(calls[2], /"id":0,"on":false\}/);
			})
			.finally(() => mock.timers.reset())
	);
});

// Shelly che il router ha spostato da .30 a .35 (dispositivo 15 del 08/11): all'IP vecchio non risponde nessuno
const movedShelly = (): DeviceType => ({...device(5, 'ACTUATOR'), ip: '192.168.1.30', mac: 'AA:BB:CC:00:00:05'});

const mockMovedShellyFetch = (urls: string[]) => {
	globalThis.fetch = ((input: string | URL | Request) => {
		urls.push(String(input));
		if( String(input).startsWith('http://192.168.1.30/') ) {
			return Promise.reject(new TypeError('fetch failed'));
		}
		return Promise.resolve(new Response(JSON.stringify({was_on: false}), {status: 200}));
	}) as typeof fetch;
};

test('act: Shelly irraggiungibile, ritrovato con il MAC a un altro indirizzo, ripete il comando una volta sul nuovo', () => {
	const urls: string[] = [];
	const savedAddresses: unknown[] = [];
	clearDeviceCache();
	putDeviceInCache('shelly-5', movedShelly());
	mockMovedShellyFetch(urls);

	return (
		Promise.all([loadService(), import('../../../services/database')])
			.then(([service, database]) => {
				// scansione della rete e salvataggio del nuovo indirizzo simulati: niente nmap e niente database
				const scanMock = mock.method(service, 'scanLocalNetwork', () => Promise.resolve([{ip: '192.168.1.35', mac: 'aa:bb:cc:00:00:05'}]));
				const saveMock = mock.method(database, 'operateToDbByFile', (sql: unknown, params: any) => {
					savedAddresses.push(params?.lastKnownAddress);
					return Promise.resolve({changes: 1});
				});
				return (
					service.act(5, 'output', 'POWER:ON')
						.finally(() => {
							scanMock.mock.restore();
							saveMock.mock.restore();
						})
				);
			})
			.then((result: any) => {
				assert.deepEqual(result, {was_on: false});
				assert.deepEqual(urls, [
					'http://192.168.1.30/rpc/Switch.Set?id=0&on=true',
					'http://192.168.1.30/shelly',
					'http://192.168.1.35/rpc/Switch.Set?id=0&on=true'
				]);
				assert.deepEqual(savedAddresses, ['192.168.1.35']);
				assert.equal(getDeviceFromCache(5)?.ip, '192.168.1.35');
			})
	);
});

test('act: Shelly irraggiungibile e non ritrovato in rete, nessun nuovo tentativo e l\'errore resta di irraggiungibilità', () => {
	const urls: string[] = [];
	clearDeviceCache();
	putDeviceInCache('shelly-5', movedShelly());
	mockMovedShellyFetch(urls);

	return (
		loadService()
			.then((service) => {
				const scanMock = mock.method(service, 'scanLocalNetwork', () => Promise.resolve([]));
				return (
					assert.rejects(service.act(5, 'output', 'POWER:ON'), {name: 'ShellyRpcError', kind: 'NETWORK', ip: '192.168.1.30'})
						.finally(() => scanMock.mock.restore())
				);
			})
			.then(() => {
				assert.deepEqual(urls, [
					'http://192.168.1.30/rpc/Switch.Set?id=0&on=true',
					'http://192.168.1.30/shelly'
				]);
				assert.equal(getDeviceFromCache(5)?.ip, '192.168.1.30');
			})
	);
});

// climatizzatore Tuya (thing model del Toyotomi del 24/10): impostazioni sul data point del canale
const tuyaAirConditionerRow = {
	channelsJson: JSON.stringify([
		{position: 0, channelKey: 'output', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, vendorComponent: null, vendorProperty: 'Power', minValueJson: null, maxValueJson: null},
		{position: 1, channelKey: 'mode', kind: 'SETTING', valueType: 'STRING', unit: null, readable: true, vendorComponent: null, vendorProperty: 'mode', minValueJson: null, maxValueJson: null},
		{position: 2, channelKey: 'target_temperature', kind: 'SETTING', valueType: 'NUMBER', unit: '°C', readable: true, vendorComponent: null, vendorProperty: 'temp_set', minValueJson: '16', maxValueJson: '31'},
		{position: 3, channelKey: 'temperature', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: '°C', readable: true, vendorComponent: null, vendorProperty: 'temp_current', minValueJson: null, maxValueJson: null}
	])
};

test('act sul climatizzatore Tuya: SET sul data point con lo scale del modello, rifiutati i valori fuori dal modello', () => {
	const sent: unknown[] = [];
	clearDeviceCache();
	rowsByDeviceID[11] = tuyaAirConditionerRow;
	putDeviceInCache('tuya-11', {
		...device(11, 'SENSOR_ACTUATOR'),
		family: 'tuya',
		hardware: {id: 'tuya-11', name: 'Climatizzatore', gen: '', localKey: null, status: {}, config: {
			temp_set: {dpId: 2, type: 'value', scale: 1, unit: '℃', min: 160, max: 310, range: null, writable: true},
			mode: {dpId: 4, type: 'enum', scale: 0, unit: null, min: null, max: null, range: ['cold', 'hot', 'wet', 'wind', 'auto'], writable: true},
			temp_current: {dpId: 3, type: 'value', scale: 0, unit: '℃', min: -20, max: 100, range: null, writable: false}
		}}
	} as unknown as DeviceType);

	let refused = (promise: Promise<unknown>): Promise<string> => (
		promise
			.then(() => 'eseguito')
			.catch((e: Error) => e.message)
	);

	return (
		Promise.all([loadService(), import('../tuya/tuya.polling')])
			.then(([service, polling]) => {
				const sendMock = mock.method(polling, 'sendTuyaCommand', (id: string, properties: Record<string, unknown>) => {
					sent.push([id, properties]);
					return Promise.resolve({success: true});
				});
				return (
					service.act(11, 'target_temperature', 'SET:26')
						.then(() => service.act(11, 'mode', 'SET:cold'))
						.then(() => Promise.all([
							refused(service.act(11, 'mode', 'SET:freddo')),
							refused(service.act(11, 'target_temperature', 'SET:35')),
							refused(service.act(11, 'target_temperature', 'SET:caldo')),
							refused(service.act(11, 'temperature', 'SET:20'))
						]))
						.finally(() => sendMock.mock.restore())
				);
			})
			.then(([wrongMode, tooHot, notNumber, readOnly]: string[]) => {
				assert.deepEqual(sent, [['tuya-11', {temp_set: 260}], ['tuya-11', {mode: 'cold'}]]);
				assert.match(wrongMode, /non valido per mode: ammessi cold, hot, wet, wind, auto/);
				assert.match(tooHot, /non valido per target_temperature: massimo 31/);
				assert.match(notNumber, /atteso un numero/);
				assert.match(readOnly, /non valido per le impostazioni del dispositivo Tuya 11/);
			})
	);
});

// robot Matter (cluster del DEEBOT T50 letti il 28/11, ridotti): cleaning, mode e status sull'endpoint 1
const matterRobotRow = {
	channelsJson: JSON.stringify([
		{position: 0, channelKey: 'cleaning', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, vendorComponent: '1', vendorProperty: 'rvcOperationalState.operationalState', minValueJson: null, maxValueJson: null},
		{position: 1, channelKey: 'mode', kind: 'SETTING', valueType: 'STRING', unit: null, readable: true, vendorComponent: '1', vendorProperty: 'rvcCleanMode.currentMode', minValueJson: null, maxValueJson: null},
		{position: 2, channelKey: 'status', kind: 'STATE', valueType: 'STRING', unit: null, readable: true, vendorComponent: '1', vendorProperty: 'rvcOperationalState.operationalState', minValueJson: null, maxValueJson: null}
	])
};

// robot in cache con lo stato del nodo: operationalState 66 sulla base, 2 in pausa
const matterRobotAt = (operationalState: number): DeviceType => ({
	...device(12, 'ACTUATOR'),
	family: 'matter',
	hardware: {id: '7', name: 'Robot', gen: '', config: {}, status: {'1': {
		rvcRunMode: {
			supportedModes: [{label: 'Idle', mode: 0, modeTags: [{value: 16384}]}, {label: 'Cleaning', mode: 1, modeTags: [{value: 16385}]}],
			currentMode: 0
		},
		rvcCleanMode: {
			supportedModes: [{label: 'Vacuum & Mop', mode: 0, modeTags: [{value: 16386}, {value: 16385}]}, {label: 'Vacuum-Only', mode: 1, modeTags: [{value: 16385}]}],
			currentMode: 1
		},
		rvcOperationalState: {operationalState}
	}}}
} as unknown as DeviceType);

test('act sul robot Matter: avvio, ripresa, pausa, base e modo con i comandi dei cluster dei robot', () => {
	const sent: unknown[] = [];
	clearDeviceCache();
	rowsByDeviceID[12] = matterRobotRow;
	putDeviceInCache('matter-12', matterRobotAt(66));

	let refused = (promise: Promise<unknown>): Promise<string> => (
		promise
			.then(() => 'eseguito')
			.catch((e: Error) => e.message)
	);

	return (
		Promise.all([loadService(), import('../matter/matter.adapter')])
			.then(([service, matter]) => {
				const commandMock = mock.method(matter.matterAdapter, 'command', (nodeId: string, endpoint: number, behavior: string, name: string, request?: unknown) => {
					sent.push([nodeId, endpoint, behavior, name, request ?? null]);
					return Promise.resolve({});
				});
				return (
					// sulla base: SET:true avvia con il modo Cleaning del Run Mode
					service.act(12, 'cleaning', 'SET:true')
						// in pausa: SET:true riprende la pulizia
						.then(() => putDeviceInCache('matter-12', matterRobotAt(2)))
						.then(() => service.act(12, 'cleaning', 'SET:true'))
						.then(() => service.act(12, 'cleaning', 'SET:false'))
						.then(() => service.act(12, 'mode', 'SET:chargego'))
						.then(() => service.act(12, 'mode', 'SET:Vacuum & Mop'))
						.then(() => Promise.all([
							refused(service.act(12, 'mode', 'SET:Turbo')),
							refused(service.act(12, 'cleaning', 'SET:forse')),
							refused(service.act(12, 'status', 'SET:Running'))
						]))
						.finally(() => commandMock.mock.restore())
				);
			})
			.then(([wrongMode, wrongCleaning, readOnly]: string[]) => {
				assert.deepEqual(sent, [
					['7', 1, 'rvcRunMode', 'changeToMode', {newMode: 1}],
					['7', 1, 'rvcOperationalState', 'resume', null],
					['7', 1, 'rvcOperationalState', 'pause', null],
					['7', 1, 'rvcOperationalState', 'goHome', null],
					['7', 1, 'rvcCleanMode', 'changeToMode', {newMode: 0}]
				]);
				assert.match(wrongMode, /non valido per mode del robot Matter 12: ammessi chargego, Vacuum & Mop, Vacuum-Only/);
				assert.match(wrongCleaning, /non valido per cleaning del robot Matter 12/);
				assert.match(readOnly, /non gestita/);
			})
	);
});
