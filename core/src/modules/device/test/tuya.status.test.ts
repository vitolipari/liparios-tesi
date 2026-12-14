import assert from 'node:assert/strict';
import test from 'node:test';
import {deviceTypeToEntities} from '../device.mapper';
import {DeviceCatalogItem, DeviceType, SensorType} from '../device.model';
import {applyDeviceStatusSnapshot, DeviceStatusChannel} from '../device.utils';
import {TuyaStatusSnapshot} from '../tuya/tuya.device.model';
import {
	applyTuyaReportTimes,
	readTuyaChannelStatus,
	readTuyaSignalStatus,
	TUYA_SIGNAL_UNKNOWN
} from '../tuya/tuya.sdk';

/*
 Fixture reali, estratte dal sensore "T & H Sensor" (bf10b66d5db6c90d4a8w8j)
 con /v2.0/cloud/thing/{id}/model e /v2.0/cloud/thing/{id}/shadow/properties.

 Il dispositivo è dichiarato category "tdq" (Breaker) pur essendo un sensore di
 temperatura e umidità: gli endpoint iot-03 standard rispondono vuoto, e i dati
 arrivano solo dal thing model v2.0.

 Forma dello snapshot attesa da questo test: la vista NORMALIZZATA prodotta da
 `getTuyaFullConfigAndStatus`, che unisce model e properties indicizzando per
 `code`. La normalizzazione serve perché il resolver riceve solo (channel,
 snapshot) e lo `scale` vive nel model, non nelle properties: senza fusione non
 avrebbe modo di scalare il valore. È una scelta di progetto, non un vincolo —
 se preferisci una forma diversa, questo test è la specifica da cambiare.
*/

const snapshot: TuyaStatusSnapshot = {
	temp_unit_convert: {dpId: 20, type: 'enum', value: 'c', scale: 0, time: 1766485248448},
	temp_current: {dpId: 27, type: 'value', value: 306, scale: 1, time: 1788691083222},
	humidity_value: {dpId: 46, type: 'value', value: 61, scale: 0, time: 1788691083436},
	battery_state: {dpId: 101, type: 'enum', value: 'middle', scale: 0, time: 1788691083585}
};

const channel = (
	position: number,
	channelKey: string,
	valueType: DeviceStatusChannel['valueType'],
	vendorProperty: string | null,
	kind: DeviceStatusChannel['kind'] = 'MEASUREMENT',
	unit: string | null = null
): DeviceStatusChannel => ({
	position,
	channelKey,
	kind,
	valueType,
	unit,
	readable: true,
	// Tuya non ha il componente indicizzato di Shelly: resta sempre null.
	vendorComponent: null,
	vendorProperty
});

const temperature = channel(0, 'temperature', 'NUMBER', 'temp_current', 'MEASUREMENT', '°C');
const humidity = channel(1, 'humidity', 'NUMBER', 'humidity_value', 'MEASUREMENT', '%');
const battery = channel(2, 'battery', 'STRING', 'battery_state');
const temperatureUnit = channel(3, 'temperatureUnit', 'STRING', 'temp_unit_convert', 'SETTING');

const readValue = (
	channelDefinition: DeviceStatusChannel,
	statusSnapshot: unknown = snapshot
): unknown => {
	const read = readTuyaChannelStatus(channelDefinition, statusSnapshot);
	assert.ok(read.found, `il canale ${channelDefinition.channelKey} doveva essere letto`);
	return read.value;
};


/* Scala dei valori ==================================================================================================== */

test('applica lo scale alla temperatura: 306 con scale 1 vale 30,6 °C', () => {
	assert.equal(readValue(temperature), 30.6);
});

test('non applica alcuna scala quando scale è 0: l\'umidità resta 61 %', () => {
	// Il difetto classico è dividere sempre per 10: darebbe 6,1 % di umidità.
	assert.equal(readValue(humidity), 61);
});

test('lo scale è per singolo data point, non per dispositivo', () => {
	// Stesso snapshot, due DP numerici, due scale diverse: se lo scale fosse
	// una proprietà del dispositivo uno dei due valori sarebbe sbagliato.
	assert.equal(readValue(temperature), 30.6);
	assert.equal(readValue(humidity), 61);
});

test('lo scale vale anche sui valori negativi e sui limiti del range', () => {
	// -200 è il minimo dichiarato dal thing model per temp_current.
	assert.equal(
		readValue(temperature, {
			...snapshot,
			temp_current: {...snapshot.temp_current, value: -200}
		}),
		-20
	);

	assert.equal(
		readValue(temperature, {
			...snapshot,
			temp_current: {...snapshot.temp_current, value: 600}
		}),
		60
	);
});

test('lo scale è una potenza di dieci, non un fattore fisso', () => {
	// DP sintetico: nessun canale del sensore usa scale 2, ma il thing model
	// Tuya lo prevede e la formula deve essere 10^scale.
	assert.equal(
		readValue(temperature, {
			...snapshot,
			temp_current: {...snapshot.temp_current, value: 3061, scale: 2}
		}),
		30.61
	);
});


/* Tipi non numerici =================================================================================================== */

test('un enum viene restituito come stringa, non convertito in numero', () => {
	// battery_state è un enum low|middle|high: non è una percentuale.
	assert.equal(readValue(battery), 'middle');
});

test('legge anche un canale di impostazione scrivibile', () => {
	// temp_unit_convert ha accessMode rw: il sensore non è di sola lettura.
	assert.equal(readValue(temperatureUnit), 'c');
});


/* Assenze e payload non validi ======================================================================================== */

test('un data point assente dallo snapshot non viene letto', () => {
	// va_temperature è il codice della categoria standard wsdcg: questo
	// dispositivo non lo espone, e leggerlo non deve produrre un valore.
	assert.deepEqual(
		readTuyaChannelStatus(
			channel(0, 'temperature', 'NUMBER', 'va_temperature'),
			snapshot
		),
		{found: false}
	);
});

test('un canale senza vendorProperty non viene letto', () => {
	assert.deepEqual(
		readTuyaChannelStatus(channel(0, 'temperature', 'NUMBER', null), snapshot),
		{found: false}
	);
});

test('uno snapshot non valido non viene letto', () => {
	[null, undefined, 'stringa', 42, []].forEach(invalid => {
		assert.deepEqual(
			readTuyaChannelStatus(temperature, invalid),
			{found: false},
			`snapshot ${JSON.stringify(invalid)} doveva essere rifiutato`
		);
	});
});

test('un valore numerico non finito non viene letto', () => {
	[Number.NaN, Number.POSITIVE_INFINITY, 'trenta', null].forEach(invalid => {
		assert.deepEqual(
			readTuyaChannelStatus(temperature, {
				...snapshot,
				temp_current: {...snapshot.temp_current, value: invalid}
			}),
			{found: false},
			`valore ${String(invalid)} doveva essere rifiutato`
		);
	});
});


/* Segnale ============================================================================================================= */

test('il segnale non è disponibile dal cloud Tuya e vale sempre 0', () => {
	// Il cloud non espone l'RSSI. `0` è la convenzione già usata da Shelly per
	// «non letto» ed è riconosciuta come falsy dalla PWA.
	assert.equal(TUYA_SIGNAL_UNKNOWN, 0);
	assert.equal(readTuyaSignalStatus(snapshot), TUYA_SIGNAL_UNKNOWN);
	assert.equal(readTuyaSignalStatus(null), TUYA_SIGNAL_UNKNOWN);
});


/* Integrazione con il livello comune ================================================================================== */

const sensorDevice = (): SensorType => ({
	id: 1,
	family: 'tuya',
	hardware: {id: 'bf10b66d5db6c90d4a8w8j', name: 'T & H Sensor', gen: '', config: {}, status: {}},
	model: 'x3o8epevyeo3z3oa',
	matter: {id: 0, mode: '', nodeID: 0, fabricID: 0, endpiontIDs: [], bridgeEndpiontIDs: []},
	name: 'Sensore Soggiorno',
	// Un dispositivo Tuya cloud non ha un indirizzo LAN: assente, non fittizio.
	ip: '',
	mac: '',
	where: [],
	onMap: '',
	description: '',
	signalStatus: 0,
	cloud: '',
	firmware: '',
	updateAvailability: {},
	productName: 'T & H Sensor',
	hostName: '',
	availability: '',
	catalogItemId: 'TEMPERATURE_HUMIDITY_SENSOR',
	type: {id: 'TEMPERATURE_HUMIDITY_SENSOR', name: '', description: ''},
	category: {id: 'SENSOR', name: '', description: ''},
	svgIcon: '',
	emoj: '',
	imgIcon: '',
	picture: '',
	channel: [],
	status: [],
	lastTime: [],
	battery: null,
	unit: [],
	value: [],
	minThreshold: [],
	maxThreshold: []
});

test('il resolver alimenta i canali del dispositivo tramite il livello comune', () => {
	const readAt = 1788691083585;

	const updated = applyDeviceStatusSnapshot(
		sensorDevice(),
		// volutamente disordinati: il livello comune deve riordinarli per posizione
		[battery, temperature, temperatureUnit, humidity],
		snapshot,
		readAt,
		readTuyaChannelStatus
	) as SensorType;

	assert.deepEqual(
		updated.channel,
		['temperature', 'humidity', 'battery', 'temperatureUnit']
	);

	assert.deepEqual(updated.status, [30.6, 61, 'middle', 'c']);
	assert.deepEqual(updated.value, [30.6, 61, 'middle', 'c']);
	assert.deepEqual(updated.unit, ['°C', '%', '', '']);
	assert.deepEqual(updated.lastTime, [readAt, readAt, readAt, readAt]);
});

test('un canale non leggibile conserva il valore precedente', () => {
	const previous: SensorType = {
		...sensorDevice(),
		channel: ['temperature'],
		status: [21.4],
		lastTime: [1788600000000]
	};

	const updated = applyDeviceStatusSnapshot(
		previous,
		[{...temperature, readable: false}],
		snapshot,
		1788691083585,
		readTuyaChannelStatus
	);

	assert.deepEqual(updated.status, [21.4]);
	assert.deepEqual(updated.lastTime, [1788600000000]);
});

test('lastTime è l\'istante del report di ogni data point, non quello della lettura', () => {
	const readAt = 1788700000000;
	const previous: SensorType = {
		...sensorDevice(),
		channel: ['temperature', 'humidity', 'battery'],
		status: [21.4, 50, 'high'],
		lastTime: [1788600000000, 1788600000000, 1788600000000]
	};
	const channels = [{...temperature, readable: false}, humidity, battery];

	const updated = applyTuyaReportTimes(
		applyDeviceStatusSnapshot(previous, channels, snapshot, readAt, readTuyaChannelStatus),
		channels,
		snapshot,
		readAt
	);

	// la temperatura non è stata letta e conserva il lastTime precedente
	assert.deepEqual(updated.lastTime, [1788600000000, 1788691083436, 1788691083585]);
});


/* Climatizzatore ====================================================================================================== */

// valori reali del climatizzatore Toyotomi (bf5efb8346f5a1a1aajrf5) letti il 24/10, nella forma normalizzata
const airConditionerSnapshot: TuyaStatusSnapshot = {
	Power: {dpId: 1, type: 'bool', value: true, scale: 0, time: 1792832987049},
	temp_set: {dpId: 2, type: 'value', value: 230, scale: 1, time: 1792832965766},
	temp_current: {dpId: 3, type: 'value', value: 26, scale: 0, time: 1792833155156},
	mode: {dpId: 4, type: 'enum', value: 'cold', scale: 0, time: 1792832965766},
	windspeed: {dpId: 5, type: 'enum', value: 'high', scale: 0, time: 1792832965766},
	humidity_current: {dpId: 18, type: 'value', value: 0, scale: 0, time: 1792832965766},
	up_down_sweep: {dpId: 113, type: 'enum', value: '0', scale: 0, time: 1792832965766},
	left_right_sweep: {dpId: 114, type: 'enum', value: '0', scale: 0, time: 1792832965766},
	up_down_freeze: {dpId: 126, type: 'enum', value: '0', scale: 0, time: 1792832965766},
	left_right_freeze: {dpId: 127, type: 'enum', value: '3', scale: 0, time: 1792832965766}
};

const airConditionerCatalogItem: DeviceCatalogItem = {
	id: 'AIR_CONDITIONER',
	name: 'Climatizzatore',
	svgIcon: null,
	emojIcon: null,
	imgIcon: null,
	description: null,
	source: 'TYPE',
	usage: null,
	compatibleTypes: ['AIR_CONDITIONER', 'SENSING_AIR_CONDITIONER']
};

test('il mapper costruisce i canali Tuya del climatizzatore e li legge dal thing model', () => {
	let airConditioner: DeviceType = {
		...sensorDevice(),
		hardware: {id: 'bf5efb8346f5a1a1aajrf5', name: 'Climatizzatore', gen: '', config: {}, status: {}},
		catalogItemId: 'AIR_CONDITIONER',
		type: {id: 'AIR_CONDITIONER', name: '', description: ''}
	};

	let entities = deviceTypeToEntities(airConditioner, airConditionerCatalogItem);

	assert.deepEqual(
		entities.channels
			.map((current: any) => [current.channelKey, current.kind, current.vendorProperty])
		,
		[
			['output', 'STATE', 'Power'],
			['mode', 'SETTING', 'mode'],
			['target_temperature', 'SETTING', 'temp_set'],
			['fan', 'SETTING', 'windspeed'],
			['air_flow_vertical', 'SETTING', 'up_down_sweep'],
			['air_flow_horizontal', 'SETTING', 'left_right_sweep'],
			['temperature', 'MEASUREMENT', 'temp_current'],
			['air_flow_vertical_position', 'SETTING', 'up_down_freeze'],
			['air_flow_horizontal_position', 'SETTING', 'left_right_freeze']
		]
	);

	let updated = applyDeviceStatusSnapshot(
		airConditioner,
		entities.channels,
		airConditionerSnapshot,
		1792833200000,
		readTuyaChannelStatus
	);

	// temp_set 230 con scale 1 vale 23 °C; l'umidità del modello non diventa un canale
	assert.deepEqual(updated.status, [true, 'cold', 23, 'high', '0', '0', 26, '0', '3']);
});

test('il climatizzatore con sensori ambiente (SENSING_AIR_CONDITIONER) ha gli stessi canali Tuya di AIR_CONDITIONER', () => {
	let airConditioner: DeviceType = {
		...sensorDevice(),
		hardware: {id: 'bf5efb8346f5a1a1aajrf5', name: 'Climatizzatore', gen: '', config: {}, status: {}},
		catalogItemId: 'AIR_CONDITIONER',
		type: {id: 'AIR_CONDITIONER', name: '', description: ''}
	};
	let sensingAirConditioner: DeviceType = {
		...airConditioner,
		type: {id: 'SENSING_AIR_CONDITIONER', name: '', description: ''}
	};

	let channels = deviceTypeToEntities(airConditioner, airConditionerCatalogItem).channels;
	let sensingChannels = deviceTypeToEntities(sensingAirConditioner, airConditionerCatalogItem).channels;

	assert.deepEqual(sensingChannels, channels);
	assert.equal(sensingChannels.length, 9);
});


/* Termostato ========================================================================================================== */

// valori reali del termostato (bf836a124a8131683cchoc, categoria `wk`) letti il 15/11, nella forma normalizzata;
// ChildLock e level sono nel thing model ma non diventano canali
const thermostatSnapshot: TuyaStatusSnapshot = {
	Power: {dpId: 1, type: 'bool', value: true, scale: 0, time: 1794772953564},
	temp_set: {dpId: 3, type: 'value', value: 200, scale: 1, time: 1794772837109},
	Mode: {dpId: 4, type: 'enum', value: 'Manual', scale: 0, time: 1793575759754},
	ChildLock: {dpId: 6, type: 'bool', value: false, scale: 0, time: 1793575759918},
	temp_current: {dpId: 24, type: 'value', value: 235, scale: 1, time: 1794773257162},
	level: {dpId: 28, type: 'enum', value: 'heat', scale: 0, time: 1793575759754},
	Heating_state: {dpId: 102, type: 'bool', value: false, scale: 0, time: 1793575760493}
};

test('il mapper costruisce i canali Tuya del termostato e li legge dal thing model', () => {
	let thermostatCatalogItem: DeviceCatalogItem = {
		...airConditionerCatalogItem,
		id: 'THERMOSTAT',
		name: 'Termostato',
		compatibleTypes: ['THERMOSTAT']
	};
	let thermostat: DeviceType = {
		...sensorDevice(),
		hardware: {id: 'bf836a124a8131683cchoc', name: 'Termostato', gen: '', config: {}, status: {}},
		catalogItemId: 'THERMOSTAT',
		type: {id: 'THERMOSTAT', name: '', description: ''}
	};

	let entities = deviceTypeToEntities(thermostat, thermostatCatalogItem);

	assert.deepEqual(
		entities.channels
			.map((current: any) => [current.channelKey, current.kind, current.vendorProperty, current.writable])
		,
		[
			['output', 'STATE', 'Power', true],
			['mode', 'SETTING', 'Mode', true],
			['target_temperature', 'SETTING', 'temp_set', true],
			['temperature', 'MEASUREMENT', 'temp_current', false],
			['heating', 'STATE', 'Heating_state', false]
		]
	);

	let updated = applyDeviceStatusSnapshot(
		thermostat,
		entities.channels,
		thermostatSnapshot,
		1794773300000,
		readTuyaChannelStatus
	);

	// temp_set 200 e temp_current 235 con scale 1 valgono 20 e 23,5 °C
	assert.deepEqual(updated.status, [true, 'Manual', 20, 23.5, false]);
});
