import assert from 'node:assert/strict';
import test from 'node:test';
import {DeviceChannelEntity} from '../device.entity';
import {deviceTypeToEntities} from '../device.mapper';
import {DeviceCatalogItem, DeviceType, SensorType} from '../device.model';
import {applyDeviceStatusSnapshot, SLEEPING_DEVICE_MAX_SILENCE_MS, sleepingDeviceAvailability} from '../device.utils';
import {readShellyChannelStatus} from '../shelly/shelly.sdk';

const device = (overrides: Partial<DeviceType> = {}): DeviceType => ({
	id: 1,
	family: 'shelly',
	hardware: {id: 'shelly-1', name: '', gen: 3, config: {}, status: {}},
	model: '',
	matter: {
		id: 0,
		mode: '',
		nodeID: 0,
		fabricID: 0,
		endpiontIDs: [],
		bridgeEndpiontIDs: []
	},
	name: 'Device',
	ip: '192.168.1.20',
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
	category: {id: '', name: '', description: ''},
	svgIcon: '',
	emoj: '',
	imgIcon: '',
	picture: '',
	channel: [],
	status: [],
	lastTime: [],
	battery: null,
	...overrides
});

const channel = (
	position: number,
	channelKey: string,
	valueType: DeviceChannelEntity['valueType'],
	vendorComponent: string,
	vendorProperty: string,
	kind: DeviceChannelEntity['kind'] = 'STATE',
	unit: string | null = null
): DeviceChannelEntity => ({
	id: position + 1,
	deviceId: 1,
	position,
	channelKey,
	kind,
	valueType,
	unit,
	readable: true,
	writable: false,
	vendorComponent,
	vendorProperty,
	minValueJson: null,
	maxValueJson: null,
	createdAt: '',
	updatedAt: ''
});

const switchCatalogItem: DeviceCatalogItem = {
	id: 'GENERIC_SWITCH',
	name: 'Interruttore',
	svgIcon: null,
	emojIcon: null,
	imgIcon: null,
	description: null,
	source: 'TYPE',
	usage: null,
	compatibleTypes: ['SWITCH', 'METERED_SWITCH']
};

const shellySwitch = (functionalType: 'SWITCH' | 'METERED_SWITCH'): DeviceType => device({
	family: 'shelly',
	hardware: {id: 'shelly-1', name: '', gen: 3, config: {}, status: {}},
	model: 'S3SW-001P8EU',
	mac: '34:B7:DA:C5:BA:0C',
	catalogItemId: switchCatalogItem.id,
	type: {id: functionalType, name: '', description: ''}
});

test('normalizza false, zero e proprietà annidate dello switch', () => {
	const readAt = 123456;
	const updated = applyDeviceStatusSnapshot(
		device(),
		[
			channel(0, 'output', 'BOOLEAN', 'switch:0', 'output'),
			channel(1, 'power', 'NUMBER', 'switch:0', 'apower', 'MEASUREMENT', 'W'),
			channel(2, 'energy', 'NUMBER', 'switch:0', 'aenergy.total', 'MEASUREMENT', 'Wh')
		],
		{
			Switch: {
				output: false,
				apower: 0,
				aenergy: {total: 12.5}
			}
		},
		readAt,
		readShellyChannelStatus
	);

	assert.deepEqual(updated.channel, ['output', 'power', 'energy']);
	assert.deepEqual(updated.status, [false, 0, 12.5]);
	assert.deepEqual(updated.lastTime, [readAt, readAt, readAt]);
});

test('un sensore di umidità legge humidity:0/rh come misura numerica', () => {
	const sensor = device({
		type: {id: 'TEMPERATURE_HUMIDITY_SENSOR', name: '', description: ''},
		category: {id: 'SENSOR', name: '', description: ''},
		channel: ['humidity'],
		status: [null],
		lastTime: [null]
	}) as SensorType;
	sensor.unit = ['%'];
	sensor.value = [null];
	sensor.minThreshold = [0];
	sensor.maxThreshold = [100];

	const updated = applyDeviceStatusSnapshot(
		sensor,
		[
			channel(
				0,
				'humidity',
				'NUMBER',
				'humidity:0',
				'rh',
				'MEASUREMENT',
				'%'
			)
		],
		{Humidity: {id: 0, rh: 73.7}},
		987654,
		readShellyChannelStatus
	) as SensorType;

	assert.deepEqual(updated.status, [73.7]);
	assert.deepEqual(updated.value, [73.7]);
	assert.deepEqual(updated.unit, ['%']);
	assert.deepEqual(updated.lastTime, [987654]);
});

test('una proprietà assente conserva valore e timestamp precedenti', () => {
	const updated = applyDeviceStatusSnapshot(
		device({
			channel: ['output'],
			status: [true],
			lastTime: [111]
		}),
		[channel(0, 'output', 'BOOLEAN', 'switch:0', 'output')],
		{Switch: {}},
		222,
		readShellyChannelStatus
	);

	assert.deepEqual(updated.status, [true]);
	assert.deepEqual(updated.lastTime, [111]);
});

test('il normalizzatore comune accetta un resolver non Shelly', () => {
	const matterDevice = device({family: 'matter'});
	const matterChannel = channel(
		0,
		'occupancy',
		'BOOLEAN',
		'endpoint:1',
		'occupancy'
	);

	const updated = applyDeviceStatusSnapshot(
		matterDevice,
		[matterChannel],
		{endpoint: {occupancy: false}},
		333,
		(_channel, snapshot) => ({
			found: true,
			value: (snapshot as {endpoint: {occupancy: boolean}}).endpoint.occupancy
		})
	);

	assert.deepEqual(updated.status, [false]);
	assert.deepEqual(updated.lastTime, [333]);
});

test('il mapper assegna i canali di misura soltanto allo switch con misura', () => {
	const simpleSwitch = deviceTypeToEntities(
		shellySwitch('SWITCH'),
		switchCatalogItem
	);
	const meteredSwitch = deviceTypeToEntities(
		shellySwitch('METERED_SWITCH'),
		switchCatalogItem
	);

	assert.deepEqual(
		simpleSwitch.channels.map(current => current.channelKey),
		['output']
	);
	assert.deepEqual(
		meteredSwitch.channels.map(current => current.channelKey),
		['output', 'power', 'energy']
	);
});

test('il mapper costruisce il dimmer con misura sul componente light:0', () => {
	const dimmerCatalogItem: DeviceCatalogItem = {...switchCatalogItem, compatibleTypes: ['METERED_DIMMER']};
	const meteredDimmer = deviceTypeToEntities(
		{...shellySwitch('SWITCH'), type: {id: 'METERED_DIMMER', name: '', description: ''}},
		dimmerCatalogItem
	);

	assert.equal(meteredDimmer.binding.component, 'light:0');
	assert.deepEqual(
		meteredDimmer.channels.map(current => [current.position, current.channelKey, current.kind, current.vendorComponent, current.vendorProperty]),
		[
			[0, 'output', 'STATE', 'light:0', 'output'],
			[1, 'brightness', 'SETTING', 'light:0', 'brightness'],
			[2, 'power', 'MEASUREMENT', 'light:0', 'apower'],
			[3, 'energy', 'MEASUREMENT', 'light:0', 'aenergy.total']
		]
	);
});

test('il mapper costruisce la tapparella con misura sul componente cover:0, senza canali STATE', () => {
	const curtainCatalogItem: DeviceCatalogItem = {...switchCatalogItem, compatibleTypes: ['METERED_CURTAIN']};
	const meteredCurtain = deviceTypeToEntities(
		{...shellySwitch('SWITCH'), type: {id: 'METERED_CURTAIN', name: '', description: ''}},
		curtainCatalogItem
	);

	assert.equal(meteredCurtain.binding.component, 'cover:0');
	assert.deepEqual(
		meteredCurtain.channels.map(current => [current.position, current.channelKey, current.kind, current.writable, current.vendorComponent, current.vendorProperty]),
		[
			[0, 'movement', 'SETTING', false, 'cover:0', 'state'],
			[1, 'position', 'SETTING', true, 'cover:0', 'current_pos'],
			[2, 'power', 'MEASUREMENT', false, 'cover:0', 'apower'],
			[3, 'energy', 'MEASUREMENT', false, 'cover:0', 'aenergy.total']
		]
	);
});

test('il mapper costruisce la tapparella tramite relè con le uscite a impulso STATE su switch:0 e switch:1, comandate dai timer', () => {
	const relayCatalogItem: DeviceCatalogItem = {...switchCatalogItem, compatibleTypes: ['RELAY_CURTAIN', 'METERED_RELAY_CURTAIN']};
	const relayCurtain = deviceTypeToEntities(
		{...shellySwitch('SWITCH'), type: {id: 'RELAY_CURTAIN', name: '', description: ''}},
		relayCatalogItem
	);
	const meteredRelayCurtain = deviceTypeToEntities(
		{...shellySwitch('SWITCH'), type: {id: 'METERED_RELAY_CURTAIN', name: '', description: ''}},
		relayCatalogItem
	);

	assert.equal(relayCurtain.binding.component, 'switch:0');
	assert.deepEqual(
		relayCurtain.channels.map(current => [current.position, current.channelKey, current.kind, current.writable, current.vendorComponent, current.vendorProperty]),
		[
			[0, 'open', 'STATE', true, 'switch:0', 'output'],
			[1, 'close', 'STATE', true, 'switch:1', 'output']
		]
	);
	assert.deepEqual(
		meteredRelayCurtain.channels.map(current => [current.position, current.channelKey, current.vendorComponent, current.vendorProperty]),
		[
			[0, 'open', 'switch:0', 'output'],
			[1, 'close', 'switch:1', 'output'],
			[2, 'power_0', 'switch:0', 'apower'],
			[3, 'energy_0', 'switch:0', 'aenergy.total'],
			[4, 'power_1', 'switch:1', 'apower'],
			[5, 'energy_1', 'switch:1', 'aenergy.total']
		]
	);
});

test('il mapper costruisce lo Shelly i4 con un canale STATE in sola lettura per ogni ingresso', () => {
	const binaryCatalogItem: DeviceCatalogItem = {...switchCatalogItem, compatibleTypes: ['BINARY_STATE_SENSOR']};
	const inputs = deviceTypeToEntities(
		{...shellySwitch('SWITCH'), type: {id: 'BINARY_STATE_SENSOR', name: '', description: ''}},
		binaryCatalogItem
	);

	assert.equal(inputs.binding.component, 'input:0');
	assert.deepEqual(
		inputs.channels.map(current => [current.position, current.channelKey, current.kind, current.writable, current.vendorComponent, current.vendorProperty]),
		[
			[0, 'input_0', 'STATE', false, 'input:0', 'state'],
			[1, 'input_1', 'STATE', false, 'input:1', 'state'],
			[2, 'input_2', 'STATE', false, 'input:2', 'state'],
			[3, 'input_3', 'STATE', false, 'input:3', 'state']
		]
	);
});

test('Shelly i4: ogni ingresso si legge per indice dalla lettura completa, mai dalla chiave Input dell\'ingresso 0', () => {
	const inputChannels = [0, 1, 2, 3].map((index: number) => (
		channel(index, 'input_'+ index, 'BOOLEAN', 'input:'+ index, 'state')
	));

	// lettura completa: Input.GetStatus?id=0 e Shelly.GetStatus con tutti i componenti; l'ingresso 3 è un pulsante
	const updated = applyDeviceStatusSnapshot(
		device({
			channel: ['input_0', 'input_1', 'input_2', 'input_3'],
			status: [null, null, null, null],
			lastTime: [null, null, null, null]
		}),
		inputChannels,
		{
			Input: {id: 0, state: true},
			Shelly: {
				'input:0': {id: 0, state: true},
				'input:1': {id: 1, state: false},
				'input:2': {id: 2, state: true},
				'input:3': {id: 3, state: null}
			}
		},
		1000,
		readShellyChannelStatus
	);

	assert.deepEqual(updated.status, [true, false, true, null]);
	assert.deepEqual(updated.lastTime, [1000, 1000, 1000, 1000]);

	// senza Shelly.GetStatus gli ingressi 1-3 restano assenti, non copiano lo stato dell'ingresso 0
	const onlyInput = applyDeviceStatusSnapshot(
		device({
			channel: ['input_0', 'input_1', 'input_2', 'input_3'],
			status: [null, null, null, null],
			lastTime: [null, null, null, null]
		}),
		inputChannels,
		{Input: {id: 0, state: true}},
		2000,
		readShellyChannelStatus
	);

	assert.deepEqual(onlyInput.status, [true, null, null, null]);
});

test('il mapper rifiuta i tipi senza canali per la famiglia', () => {
	const sensorCatalogItem: DeviceCatalogItem = {...switchCatalogItem, compatibleTypes: ['TEMPERATURE_HUMIDITY_SENSOR']};

	assert.throws(
		() => deviceTypeToEntities(
			{...shellySwitch('SWITCH'), type: {id: 'TEMPERATURE_HUMIDITY_SENSOR', name: '', description: ''}},
			sensorCatalogItem
		),
		/non ancora supportato per Shelly: TEMPERATURE_HUMIDITY_SENSOR/
	);
});

test('un canale non leggibile conserva valore e timestamp precedenti', () => {
	const readOnlyChannel = channel(0, 'output', 'BOOLEAN', 'switch:0', 'output');
	const notReadable = {...readOnlyChannel, readable: false};

	const updated = applyDeviceStatusSnapshot(
		device({
			channel: ['output'],
			status: [true],
			lastTime: [111]
		}),
		[notReadable],
		{Switch: {output: false}},
		222,
		readShellyChannelStatus
	);

	assert.deepEqual(updated.status, [true]);
	assert.deepEqual(updated.lastTime, [111]);
});

test('i canali sono ordinati per posizione e gli array restano paralleli', () => {
	const updated = applyDeviceStatusSnapshot(
		device(),
		[
			channel(2, 'energy', 'NUMBER', 'switch:0', 'aenergy.total', 'MEASUREMENT', 'Wh'),
			channel(0, 'output', 'BOOLEAN', 'switch:0', 'output'),
			channel(1, 'power', 'NUMBER', 'switch:0', 'apower', 'MEASUREMENT', 'W')
		],
		{Switch: {output: true, apower: 7, aenergy: {total: 3}}},
		444,
		readShellyChannelStatus
	);

	assert.deepEqual(updated.channel, ['output', 'power', 'energy']);
	assert.deepEqual(updated.status, [true, 7, 3]);
	assert.equal(updated.status.length, updated.channel.length);
	assert.equal(updated.lastTime.length, updated.channel.length);
});

test('una lettura null è una lettura valida e aggiorna il timestamp', () => {
	const updated = applyDeviceStatusSnapshot(
		device({
			channel: ['output'],
			status: [true],
			lastTime: [111]
		}),
		[channel(0, 'output', 'BOOLEAN', 'switch:0', 'output')],
		{Switch: {output: null}},
		555,
		readShellyChannelStatus
	);

	assert.deepEqual(updated.status, [null]);
	assert.deepEqual(updated.lastTime, [555]);
});

test('un valore di tipo incompatibile conserva il precedente', () => {
	const updated = applyDeviceStatusSnapshot(
		device({
			channel: ['power'],
			status: [42],
			lastTime: [111]
		}),
		[channel(0, 'power', 'NUMBER', 'switch:0', 'apower', 'MEASUREMENT', 'W')],
		{Switch: {apower: 'non-un-numero'}},
		666,
		readShellyChannelStatus
	);

	assert.deepEqual(updated.status, [42]);
	assert.deepEqual(updated.lastTime, [111]);
});

test('un canale non ancora presente in cache parte da null', () => {
	const updated = applyDeviceStatusSnapshot(
		device({
			channel: ['output'],
			status: [true],
			lastTime: [111]
		}),
		[
			channel(0, 'output', 'BOOLEAN', 'switch:0', 'output'),
			channel(1, 'power', 'NUMBER', 'switch:0', 'apower', 'MEASUREMENT', 'W')
		],
		{Switch: {}},
		777,
		readShellyChannelStatus
	);

	assert.deepEqual(updated.status, [true, null]);
	assert.deepEqual(updated.lastTime, [111, null]);
});

test('value replica tutti i canali del sensore, non solo le misure', () => {
	const meteredSwitch = device({
		type: {id: 'METERED_SWITCH', name: '', description: ''},
		category: {id: 'SENSOR_ACTUATOR', name: '', description: ''}
	}) as SensorType;
	meteredSwitch.unit = [];
	meteredSwitch.value = [];
	meteredSwitch.minThreshold = [];
	meteredSwitch.maxThreshold = [];

	const updated = applyDeviceStatusSnapshot(
		meteredSwitch,
		[
			channel(0, 'output', 'BOOLEAN', 'switch:0', 'output'),
			channel(1, 'power', 'NUMBER', 'switch:0', 'apower', 'MEASUREMENT', 'W')
		],
		{Switch: {output: true, apower: 9}},
		888,
		readShellyChannelStatus
	) as SensorType;

	// Decisione del 2026-09-02: value replica lo stato di tutti i canali,
	// incluso quello STATE dell'attuatore, e non soltanto i MEASUREMENT.
	assert.deepEqual(updated.status, [true, 9]);
	assert.deepEqual(updated.value, [true, 9]);
	assert.deepEqual(updated.unit, ['', 'W']);
});

test('un dimmer con misura appena registrato, senza value, riceve value, unit e soglie null', () => {
	const meteredDimmer = device({
		type: {id: 'METERED_DIMMER', name: '', description: ''},
		category: {id: 'SENSOR_ACTUATOR', name: '', description: ''}
	});

	const updated = applyDeviceStatusSnapshot(
		meteredDimmer,
		[
			channel(0, 'output', 'BOOLEAN', 'light:0', 'output'),
			channel(1, 'brightness', 'NUMBER', 'light:0', 'brightness', 'SETTING', '%'),
			channel(2, 'power', 'NUMBER', 'light:0', 'apower', 'MEASUREMENT', 'W')
		],
		{Light: {output: true, brightness: 40, apower: 12}},
		999,
		readShellyChannelStatus
	) as SensorType;

	assert.deepEqual(updated.value, [true, 40, 12]);
	assert.deepEqual(updated.unit, ['', '%', 'W']);
	assert.deepEqual(updated.minThreshold, [null, null, null]);
	assert.deepEqual(updated.maxThreshold, [null, null, null]);
});

test('il mapper costruisce lo Shelly H&T di prima generazione sul componente sensor', () => {
	const sensorCatalogItem: DeviceCatalogItem = {...switchCatalogItem, compatibleTypes: ['TEMPERATURE_HUMIDITY_SENSOR']};
	const gen1Sensor = deviceTypeToEntities(
		{
			...shellySwitch('SWITCH'),
			hardware: {id: 'shellyht-3CCFC8', name: '', gen: 1, config: {}, status: {}},
			model: 'SHHT-1',
			type: {id: 'TEMPERATURE_HUMIDITY_SENSOR', name: '', description: ''}
		},
		sensorCatalogItem
	);

	assert.equal(gen1Sensor.hardware.generation, 1);
	assert.equal(gen1Sensor.binding.component, 'sensor');
	assert.deepEqual(
		gen1Sensor.channels.map(current => [current.position, current.channelKey, current.vendorComponent, current.vendorProperty, current.unit]),
		[
			[0, 'temperature', 'sensor', 'temperature', '°C'],
			[1, 'humidity', 'sensor', 'humidity', '%'],
			[2, 'battery', 'sensor', 'battery', '%']
		]
	);
});

test('un dispositivo che dorme resta ONLINE finché l\'ultima misura è recente', () => {
	const now = 1792690000000;

	assert.equal(sleepingDeviceAvailability(device({lastTime: [now - 60_000, null, now - 120_000]}), now), 'ONLINE');
	assert.equal(sleepingDeviceAvailability(device({lastTime: [now - SLEEPING_DEVICE_MAX_SILENCE_MS - 1]}), now), 'OFFLINE');
	assert.equal(sleepingDeviceAvailability(device({lastTime: [null, null]}), now), 'OFFLINE');
});

test('il mapper costruisce lo Shelly EM di prima generazione: relè e due pinze', () => {
	const energyMeterCatalogItem: DeviceCatalogItem = {...switchCatalogItem, compatibleTypes: ['POWER_METER']};
	const energyMeter = deviceTypeToEntities(
		{
			...shellySwitch('SWITCH'),
			hardware: {id: 'shellyem-48E729679B08', name: '', gen: 1, config: {}, status: {}},
			model: 'SHEM',
			type: {id: 'POWER_METER', name: '', description: ''}
		},
		energyMeterCatalogItem
	);

	assert.equal(energyMeter.binding.component, 'relay0');
	assert.deepEqual(
		energyMeter.channels.map(current => [current.position, current.channelKey, current.vendorComponent, current.vendorProperty, current.unit]),
		[
			[0, 'output', 'relay0', 'output', null],
			[1, 'power_0', 'emeter0', 'power', 'W'],
			[2, 'energy_0', 'emeter0', 'total', 'Wh'],
			[3, 'voltage', 'emeter0', 'voltage', 'V'],
			[4, 'power_1', 'emeter1', 'power', 'W'],
			[5, 'energy_1', 'emeter1', 'total', 'Wh']
		]
	);
});
