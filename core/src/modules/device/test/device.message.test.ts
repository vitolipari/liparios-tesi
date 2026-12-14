import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, mock} from 'node:test';
import {clearDeviceCache, getDeviceFromCache, refreshDeviceInCache} from '../device.cache';
import {DeviceType, SensorType} from '../device.model';

// services/database apre il database già all'import: percorso temporaneo prima di caricare repository e messaggi
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-device-message-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

after(() => rmSync(testDirectory, {recursive: true, force: true}));

const loadModules = () => Promise.all([import('../device.repository'), import('../device.message')]);

/*
 Tuya: report reale del sensore T&H ricevuto il 18/10 dal servizio messaggi (protocol 4), un data point per
 messaggio, valore grezzo (285 = 28,5 °C) e istante del report `t`.
 Shelly: messaggi reali del Mini 1 Gen3 su `status/switch:0` e `status/sys`.
 Le righe del database sono mock: il test non legge né il database né il cloud.
*/

const devId = 'bf10b66d5db6c90d4a8w8j';
const mqttDeviceId = 'shelly1pmminig3-3030f9e6988c';

const tuyaChannels = [
	{position: 0, channelKey: 'temperature', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: '°C', readable: true, writable: false, vendorComponent: null, vendorProperty: 'temp_current'},
	{position: 1, channelKey: 'humidity', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: '%', readable: true, writable: false, vendorComponent: null, vendorProperty: 'humidity_value'},
	{position: 2, channelKey: 'battery', kind: 'MEASUREMENT', valueType: 'STRING', unit: null, readable: true, writable: false, vendorComponent: null, vendorProperty: 'battery_state'}
];

const shellyChannels = [
	{position: 0, channelKey: 'output', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, writable: true, vendorComponent: 'switch:0', vendorProperty: 'output'}
];

const commonFields = {
	model: '', matter: {id: 0, mode: '', nodeID: 0, fabricID: 0, endpiontIDs: [], bridgeEndpiontIDs: []},
	ip: '', mac: '', where: [], onMap: '', description: '', signalStatus: 0, cloud: '',
	firmware: '', updateAvailability: {}, productName: '', hostName: '',
	svgIcon: '', emoj: '', imgIcon: '', picture: ''
};

const cachedSensor = (): SensorType => ({
	...commonFields,
	id: 3,
	family: 'tuya',
	hardware: {
		id: devId, name: 'T & H Sensor', gen: '',
		config: {
			temp_current: {dpId: 27, type: 'value', scale: 1, unit: '℃', min: -200, max: 600, range: null, writable: false},
			humidity_value: {dpId: 46, type: 'value', scale: 0, unit: '%', min: 0, max: 100, range: null, writable: false},
			battery_state: {dpId: 101, type: 'enum', scale: 0, unit: null, min: null, max: null, range: ['low', 'middle', 'high'], writable: false}
		},
		status: {
			humidity_value: {dpId: 46, type: 'value', value: 60, scale: 0, time: 1792350000000}
		}
	} as any,
	name: 'HT primo 3', availability: '',
	catalogItemId: 'TEMPERATURE_HUMIDITY_SENSOR',
	type: {id: 'TEMPERATURE_HUMIDITY_SENSOR', name: '', description: ''},
	category: {id: 'SENSOR', name: '', description: ''},
	channel: ['temperature', 'humidity', 'battery'],
	status: [null, 60, null],
	lastTime: [null, 1792350000000, null],
	battery: null, unit: ['°C', '%', ''], value: [null, 60, null], minThreshold: [], maxThreshold: []
});

const cachedShelly = (): DeviceType => ({
	...commonFields,
	id: 1,
	family: 'shelly',
	hardware: {
		id: mqttDeviceId, name: 'Shelly 1PM Mini Gen3', gen: '3',
		config: {},
		status: {
			Switch: {id: 0, source: 'init', output: false, apower: 0},
			WiFi: {rssi: -60}
		}
	} as any,
	name: 'Luce studio', availability: 'ONLINE',
	catalogItemId: 'LIGHT',
	type: {id: 'LIGHT', name: '', description: ''},
	category: {id: 'ACTUATOR', name: '', description: ''},
	channel: ['output'],
	status: [false],
	lastTime: [1792350000000]
} as unknown as DeviceType);

const mockRows = (repository: any, rows: unknown[]) => (
	mock.method(repository, 'getDeviceByPhysicalId', () => Promise.resolve(rows))
);

const tuyaRow = {id: 3, integration: 'tuya', channelsJson: JSON.stringify(tuyaChannels)};
const shellyRow = {id: 1, integration: 'shelly', channelsJson: JSON.stringify(shellyChannels)};

test('Tuya: un report di temperatura aggiorna solo il suo canale, con scala e istante del report', () => (
	loadModules().then(([repository, {applyDeviceQueueMessage}]) => {
		clearDeviceCache();
		refreshDeviceInCache(cachedSensor());
		mockRows(repository, [tuyaRow]);

		return applyDeviceQueueMessage({
			kind: 'data-points',
			physicalId: devId,
			dataPoints: [{code: 'temp_current', t: 1792352926810, '27': 285, value: 285}],
			receivedAt: 1792352927000
		})
			.then(devices => {
				const cached = getDeviceFromCache(3) as SensorType;

				assert.equal(devices.length, 1);
				assert.deepEqual(cached.status, [28.5, 60, null]);
				assert.deepEqual(cached.lastTime, [1792352926810, 1792350000000, null]);
				assert.equal((cached.hardware as any).status.temp_current.value, 285);
			})
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

test('un messaggio di un dispositivo non in cache non aggiorna nulla', () => (
	loadModules().then(([repository, {applyDeviceQueueMessage}]) => {
		clearDeviceCache();
		mockRows(repository, [tuyaRow]);

		return applyDeviceQueueMessage({kind: 'data-points', physicalId: devId, dataPoints: [{code: 'temp_current', t: 1, value: 285}], receivedAt: 1})
			.then(devices => assert.equal(devices.length, 0))
			.finally(() => mock.restoreAll());
	})
));

test('Shelly: status/switch:0 aggiorna output e lastTime e conserva i campi non ricevuti', () => (
	loadModules().then(([repository, {applyDeviceQueueMessage}]) => {
		clearDeviceCache();
		refreshDeviceInCache(cachedShelly());
		mockRows(repository, [shellyRow]);

		return applyDeviceQueueMessage({
			kind: 'component-status',
			physicalId: mqttDeviceId,
			component: 'switch:0',
			status: {id: 0, source: 'HTTP_in', output: true},
			receivedAt: 1792352927000
		})
			.then(devices => {
				const cached = getDeviceFromCache(1) as DeviceType;
				const snapshot = (cached.hardware as any).status;

				assert.equal(devices.length, 1);
				assert.deepEqual(cached.status, [true]);
				assert.deepEqual(cached.lastTime, [1792352927000]);
				assert.deepEqual(snapshot.Switch, {id: 0, source: 'HTTP_in', output: true, apower: 0});
				assert.deepEqual(snapshot.WiFi, {rssi: -60});
			})
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

test('Shelly: un componente che nessun canale legge (status/sys) non tocca la cache', () => (
	loadModules().then(([repository, {applyDeviceQueueMessage}]) => {
		clearDeviceCache();
		refreshDeviceInCache(cachedShelly());
		mockRows(repository, [shellyRow]);

		return applyDeviceQueueMessage({
			kind: 'component-status',
			physicalId: mqttDeviceId,
			component: 'sys',
			status: {uptime: 296276},
			receivedAt: 1792352927000
		})
			.then(devices => {
				assert.equal(devices.length, 0);
				assert.deepEqual((getDeviceFromCache(1) as DeviceType).lastTime, [1792350000000]);
			})
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

test('Shelly: online false porta il dispositivo OFFLINE, un secondo messaggio uguale non aggiorna', () => (
	loadModules().then(([repository, {applyDeviceQueueMessage}]) => {
		clearDeviceCache();
		refreshDeviceInCache(cachedShelly());
		mockRows(repository, [shellyRow]);

		const offline = {kind: 'availability' as const, physicalId: mqttDeviceId, availability: 'OFFLINE' as const, receivedAt: 1};

		return applyDeviceQueueMessage(offline)
			.then(devices => {
				assert.equal(devices.length, 1);
				assert.equal((getDeviceFromCache(1) as DeviceType).availability, 'OFFLINE');
				return applyDeviceQueueMessage(offline);
			})
			.then(devices => assert.equal(devices.length, 0))
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

test('il database si legge al primo messaggio dell\'hardware e di nuovo solo se cambiano i dispositivi in cache', () => (
	loadModules().then(([repository, {applyDeviceQueueMessage}]) => {
		// identificativo usato solo qui, così le righe ricordate dagli altri test non contano
		const physicalId = 'shellyplus1-memoria';
		const device = {...cachedShelly(), hardware: {...cachedShelly().hardware, id: physicalId}} as DeviceType;
		const message = (output: boolean) => ({
			kind: 'component-status' as const, physicalId, component: 'switch:0', status: {output}, receivedAt: 1
		});

		clearDeviceCache();
		refreshDeviceInCache(device);
		const query = mockRows(repository, [shellyRow]);

		return applyDeviceQueueMessage(message(true))
			.then(() => applyDeviceQueueMessage(message(false)))
			.then(() => {
				assert.equal(query.mock.callCount(), 1);
				refreshDeviceInCache({...device, id: 2} as DeviceType);
				return applyDeviceQueueMessage(message(true));
			})
			.then(() => assert.equal(query.mock.callCount(), 2))
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

test('un messaggio Shelly non tocca una riga Tuya con lo stesso identificativo', () => (
	loadModules().then(([repository, {applyDeviceQueueMessage}]) => {
		clearDeviceCache();
		refreshDeviceInCache(cachedSensor());
		mockRows(repository, [tuyaRow]);

		return applyDeviceQueueMessage({kind: 'availability', physicalId: devId, availability: 'OFFLINE', receivedAt: 1})
			.then(devices => assert.equal(devices.length, 0))
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

// Shelly H&T Gen1: messaggi reali del 22/10 su shellies/shellyht-3CCFC8/sensor/<misura>
const gen1MqttDeviceId = 'shellyht-3CCFC8';

const gen1Channels = [
	{position: 0, channelKey: 'temperature', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: '°C', readable: true, writable: false, vendorComponent: 'sensor', vendorProperty: 'temperature'},
	{position: 1, channelKey: 'humidity', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: '%', readable: true, writable: false, vendorComponent: 'sensor', vendorProperty: 'humidity'},
	{position: 2, channelKey: 'battery', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: '%', readable: true, writable: false, vendorComponent: 'sensor', vendorProperty: 'battery'}
];

// appena registrato mentre dormiva: nessuna misura
const cachedGen1Sensor = (): DeviceType => ({
	...commonFields,
	id: 8,
	family: 'shelly',
	hardware: {id: gen1MqttDeviceId, name: 'Shelly H&T', gen: '1', config: {}, status: {}} as any,
	name: 'HT soggiorno', availability: 'OFFLINE',
	catalogItemId: 'TEMPERATURE_HUMIDITY_SENSOR',
	type: {id: 'TEMPERATURE_HUMIDITY_SENSOR', name: '', description: ''},
	category: {id: 'SENSOR', name: '', description: ''},
	channel: ['temperature', 'humidity', 'battery'],
	status: [null, null, null],
	lastTime: [null, null, null]
} as unknown as DeviceType);

test('Shelly Gen1: sensor/<misura> aggiorna i canali del sensore, act_reasons si scarta', () => (
	Promise.all([loadModules(), import('../mqtt/subscriber')]).then(([[repository, {applyDeviceQueueMessage}], {shellyQueueMessage}]) => {
		clearDeviceCache();
		refreshDeviceInCache(cachedGen1Sensor());
		mockRows(repository, [{id: 8, integration: 'shelly', generation: 1, model: 'SHHT-1', channelsJson: JSON.stringify(gen1Channels)}]);

		let messages = [
			shellyQueueMessage(gen1MqttDeviceId, 'sensor/temperature', 28.88, 1792687200000),
			shellyQueueMessage(gen1MqttDeviceId, 'sensor/humidity', 55, 1792687200100),
			shellyQueueMessage(gen1MqttDeviceId, 'sensor/battery', 100, 1792687200200)
		];

		assert.equal(shellyQueueMessage(gen1MqttDeviceId, 'sensor/act_reasons', ['poweron'], 1792687200300), null);
		assert.deepEqual(messages[0], {kind: 'component-status', physicalId: gen1MqttDeviceId, component: 'sensor', status: {temperature: 28.88}, receivedAt: 1792687200000});

		return messages
			.reduce(
				(chain: Promise<unknown>, message: any) => chain.then(() => applyDeviceQueueMessage(message)),
				Promise.resolve()
			)
			.then(() => {
				const cached = getDeviceFromCache(8) as DeviceType;

				// ogni misura prende l'istante del suo messaggio; lo snapshot del componente sensor resta unito
				assert.deepEqual(cached.status, [28.88, 55, 100]);
				assert.deepEqual(cached.lastTime, [1792687200000, 1792687200100, 1792687200200]);
				assert.deepEqual((cached.hardware as any).status.sensor, {temperature: 28.88, humidity: 55, battery: 100});
				assert.equal(cached.availability, 'ONLINE');

				// a ogni addormentamento arriva online false: per un dispositivo che dorme non cambia nulla
				return applyDeviceQueueMessage({kind: 'availability', physicalId: gen1MqttDeviceId, availability: 'OFFLINE', receivedAt: 1792687260000});
			})
			.then((devices: DeviceType[]) => {
				assert.deepEqual(devices, []);
				assert.equal((getDeviceFromCache(8) as DeviceType).availability, 'ONLINE');
			})
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

// a ogni sveglia l'H&T pubblica le misure quasi insieme e i messaggi partono prima che il precedente abbia aggiornato
// la cache (scenario 26 del 05/11: la ventola si accendeva e si spegneva con l'umidità della sveglia prima)
test('Shelly Gen1: sensor/<misura> arrivati insieme vedono ognuno la cache aggiornata dal precedente', () => (
	Promise.all([loadModules(), import('../mqtt/subscriber')]).then(([[repository, {applyDeviceQueueMessage}], {shellyQueueMessage}]) => {
		clearDeviceCache();
		refreshDeviceInCache({
			...cachedGen1Sensor(),
			hardware: {id: gen1MqttDeviceId, name: 'Shelly H&T', gen: '1', config: {}, status: {sensor: {temperature: 24, humidity: 56.5, battery: 100}}},
			status: [24, 56.5, 100],
			lastTime: [1792687200000, 1792687200000, 1792687200000]
		} as unknown as DeviceType);
		mockRows(repository, [{id: 8, integration: 'shelly', generation: 1, model: 'SHHT-1', channelsJson: JSON.stringify(gen1Channels)}]);

		let messages = [
			shellyQueueMessage(gen1MqttDeviceId, 'sensor/temperature', 24.5, 1792687800000),
			shellyQueueMessage(gen1MqttDeviceId, 'sensor/humidity', 52, 1792687800010),
			shellyQueueMessage(gen1MqttDeviceId, 'sensor/battery', 100, 1792687800020)
		];

		return Promise.all(
			messages
				.map((message: any) => applyDeviceQueueMessage(message))
		)
			.then((results: DeviceType[][]) => {
				const cached = getDeviceFromCache(8) as DeviceType;

				// umidità che gli scenari ricevono a ogni messaggio: prima della correzione 56.5, 52, 56.5
				assert.deepEqual(
					results
						.map((devices: DeviceType[]) => devices[0].status[1])
					,
					[56.5, 52, 52]
				);
				assert.deepEqual(cached.status, [24.5, 52, 100]);
				assert.deepEqual((cached.hardware as any).status.sensor, {temperature: 24.5, humidity: 52, battery: 100});
			})
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

// le misure di una sveglia arrivano spesso nello stesso millisecondo: ogni messaggio aggiorna solo la sua misura,
// così l'umidità ha un lastTime nuovo sul messaggio humidity e lo scenario la valuta lì (scenario 26 del 12/11: con
// tutto il componente ricalcolato dal primo messaggio scattava una sveglia dopo, con l'umidità vecchia)
test('Shelly Gen1: sensor/<misura> nello stesso millisecondo, lo scenario valuta l\'umidità sul suo messaggio', () => (
	Promise.all([loadModules(), import('../mqtt/subscriber'), import('../../scenario/scenario.engine')]).then(([[repository, {applyDeviceQueueMessage}], {shellyQueueMessage}, {findTriggeredScenarios}]) => {
		clearDeviceCache();
		refreshDeviceInCache({
			...cachedGen1Sensor(),
			hardware: {id: gen1MqttDeviceId, name: 'Shelly H&T', gen: '1', config: {}, status: {sensor: {temperature: 26, humidity: 58, battery: 100}}},
			status: [26, 58, 100],
			lastTime: [1792687200000, 1792687200000, 1792687200000]
		} as unknown as DeviceType);
		mockRows(repository, [{id: 8, integration: 'shelly', generation: 1, model: 'SHHT-1', channelsJson: JSON.stringify(gen1Channels)}]);

		// scenario 26 del DB di sviluppo: umidità sopra 59
		const humidityScenario = {
			id: 26, name: 'Umidita Cabina Armadio', description: '', enabled: true, isImmediate: false,
			triggers: [{id: 521, device: {id: 8}, channel: {id: 26, name: 'humidity'}, eventValueFrom: '59', eventValueUpTo: null, eventValueAt: null, unit: '%', valueType: 'NUMBER'}],
			actions: []
		} as any;

		let messages = [
			shellyQueueMessage(gen1MqttDeviceId, 'sensor/temperature', 25.4, 1792687800000),
			shellyQueueMessage(gen1MqttDeviceId, 'sensor/humidity', 62, 1792687800000),
			shellyQueueMessage(gen1MqttDeviceId, 'sensor/battery', 100, 1792687800000)
		];
		let triggered: number[] = [];

		return messages
			.reduce(
				(chain: Promise<unknown>, message: any) => chain.then(() => {
					const previous = getDeviceFromCache(8) as DeviceType;

					return applyDeviceQueueMessage(message)
						.then((devices: DeviceType[]) => {
							triggered.push(findTriggeredScenarios([humidityScenario], previous, devices[0]).length);
						});
				}),
				Promise.resolve()
			)
			.then(() => {
				const cached = getDeviceFromCache(8) as DeviceType;

				// solo il messaggio humidity lancia lo scenario: temperature e battery non toccano l'umidità
				assert.deepEqual(triggered, [0, 1, 0]);
				assert.deepEqual(cached.status, [25.4, 62, 100]);
				assert.deepEqual(cached.lastTime, [1792687800000, 1792687800000, 1792687800000]);
			})
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

// Shelly EM Gen1 (alimentato da rete): relè e due pinze su componenti distinti
const emMqttDeviceId = 'shellyem-48E729679B08';

const emChannels = [
	{position: 0, channelKey: 'output', kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, writable: true, vendorComponent: 'relay0', vendorProperty: 'output'},
	{position: 1, channelKey: 'power_0', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: 'W', readable: true, writable: false, vendorComponent: 'emeter0', vendorProperty: 'power'},
	{position: 2, channelKey: 'energy_0', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: 'Wh', readable: true, writable: false, vendorComponent: 'emeter0', vendorProperty: 'total'},
	{position: 3, channelKey: 'voltage', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: 'V', readable: true, writable: false, vendorComponent: 'emeter0', vendorProperty: 'voltage'},
	{position: 4, channelKey: 'power_1', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: 'W', readable: true, writable: false, vendorComponent: 'emeter1', vendorProperty: 'power'},
	{position: 5, channelKey: 'energy_1', kind: 'MEASUREMENT', valueType: 'NUMBER', unit: 'Wh', readable: true, writable: false, vendorComponent: 'emeter1', vendorProperty: 'total'}
];

const cachedEnergyMeter = (): DeviceType => ({
	...commonFields,
	id: 10,
	family: 'shelly',
	hardware: {id: emMqttDeviceId, name: 'Shelly EM', gen: '1', config: {}, status: {}} as any,
	name: 'Energia', availability: 'ONLINE',
	catalogItemId: 'ENERGY_METER',
	type: {id: 'POWER_METER', name: '', description: ''},
	category: {id: 'SENSOR_ACTUATOR', name: '', description: ''},
	channel: ['output', 'power_0', 'energy_0', 'voltage', 'power_1', 'energy_1'],
	status: [null, null, null, null, null, null],
	lastTime: [null, null, null, null, null, null]
} as unknown as DeviceType);

test('Shelly EM Gen1: relay/0 e emeter/<n>/<misura> aggiornano i canali, online false vale', () => (
	Promise.all([loadModules(), import('../mqtt/subscriber')]).then(([[repository, {applyDeviceQueueMessage}], {shellyQueueMessage}]) => {
		clearDeviceCache();
		refreshDeviceInCache(cachedEnergyMeter());
		mockRows(repository, [{id: 10, integration: 'shelly', generation: 1, model: 'SHEM', channelsJson: JSON.stringify(emChannels)}]);

		let messages = [
			shellyQueueMessage(emMqttDeviceId, 'relay/0', 'on', 1792690000000),
			shellyQueueMessage(emMqttDeviceId, 'emeter/0/power', 65.94, 1792690000100),
			shellyQueueMessage(emMqttDeviceId, 'emeter/1/total', 2872922.9, 1792690000200)
		];

		assert.deepEqual(messages[0], {kind: 'component-status', physicalId: emMqttDeviceId, component: 'relay0', status: {output: true}, receivedAt: 1792690000000});
		assert.equal(shellyQueueMessage(emMqttDeviceId, 'relay/0', 'acceso', 1), null);

		return messages
			.reduce(
				(chain: Promise<unknown>, message: any) => chain.then(() => applyDeviceQueueMessage(message)),
				Promise.resolve()
			)
			.then(() => {
				const cached = getDeviceFromCache(10) as DeviceType;
				assert.deepEqual(cached.status, [true, 65.94, null, null, null, 2872922.9]);

				// alimentato da rete: online false vuol dire davvero irraggiungibile
				return applyDeviceQueueMessage({kind: 'availability', physicalId: emMqttDeviceId, availability: 'OFFLINE', receivedAt: 1792690060000});
			})
			.then(() => {
				assert.equal((getDeviceFromCache(10) as DeviceType).availability, 'OFFLINE');
			})
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));

// Shelly i4 Gen3: quattro ingressi, ognuno pubblica status/input:<n> con {id, state}
const i4MqttDeviceId = 'shelly1g3-i4-prova';

const i4Channels = [0, 1, 2, 3].map((index: number) => (
	{position: index, channelKey: 'input_'+ index, kind: 'STATE', valueType: 'BOOLEAN', unit: null, readable: true, writable: false, vendorComponent: 'input:'+ index, vendorProperty: 'state'}
));

const cachedI4 = (): DeviceType => ({
	...commonFields,
	id: 13,
	family: 'shelly',
	hardware: {
		id: i4MqttDeviceId, name: 'Shelly I4 Gen3', gen: '3', config: {},
		status: {
			Input: {id: 0, state: false},
			Shelly: {
				'input:0': {id: 0, state: false},
				'input:1': {id: 1, state: false},
				'input:2': {id: 2, state: false},
				'input:3': {id: 3, state: false}
			}
		}
	} as any,
	name: 'Ingressi', availability: 'ONLINE',
	catalogItemId: 'BINARY_STATE_SENSOR',
	type: {id: 'BINARY_STATE_SENSOR', name: '', description: ''},
	category: {id: 'SENSOR', name: '', description: ''},
	channel: ['input_0', 'input_1', 'input_2', 'input_3'],
	status: [false, false, false, false],
	lastTime: [1792700000000, 1792700000000, 1792700000000, 1792700000000]
} as unknown as DeviceType);

test('Shelly i4: status/input:<n> aggiorna solo il suo ingresso, anche quando il messaggio successivo è dell\'ingresso 0', () => (
	loadModules().then(([repository, {applyDeviceQueueMessage}]) => {
		clearDeviceCache();
		refreshDeviceInCache(cachedI4());
		mockRows(repository, [{id: 13, integration: 'shelly', channelsJson: JSON.stringify(i4Channels)}]);

		return applyDeviceQueueMessage({kind: 'component-status', physicalId: i4MqttDeviceId, component: 'input:2', status: {id: 2, state: true}, receivedAt: 1792700060000})
			.then(() => {
				const cached = getDeviceFromCache(13) as DeviceType;
				assert.deepEqual(cached.status, [false, false, true, false]);
				assert.deepEqual(cached.lastTime, [1792700000000, 1792700000000, 1792700060000, 1792700000000]);

				return applyDeviceQueueMessage({kind: 'component-status', physicalId: i4MqttDeviceId, component: 'input:0', status: {id: 0, state: true}, receivedAt: 1792700120000});
			})
			.then(() => {
				const cached = getDeviceFromCache(13) as DeviceType;
				assert.deepEqual(cached.status, [true, false, true, false]);
				assert.deepEqual((cached.hardware.status as any)['input:2'], {id: 2, state: true});
				assert.deepEqual((cached.hardware.status as any).Input, {id: 0, state: true});
			})
			.finally(() => {
				mock.restoreAll();
				clearDeviceCache();
			});
	})
));
