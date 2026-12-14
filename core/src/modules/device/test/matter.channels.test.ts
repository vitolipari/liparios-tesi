import assert from 'node:assert/strict';
import test from 'node:test';
import {
	MATTER_CHANNELS,
	matterEntityChannels,
	proposeMatterType,
	readMatterChannelStatus
} from '../matter/matter.channels';

// stato di un nodo come lo restituisce nodeStatus: endpoint -> cluster -> attributi
const plugStatus = {
	'0': {basicInformation: {productName: 'Presa'}},
	'1': {
		onOff: {onOff: true},
		electricalPowerMeasurement: {activePower: 12500},
		electricalEnergyMeasurement: {cumulativeEnergyImported: {energy: 3500000}}
	}
};

const sensorStatus = {
	'0': {basicInformation: {}},
	'1': {powerSource: {batChargeLevel: 1}},
	'2': {temperatureMeasurement: {measuredValue: 2150}},
	'3': {relativeHumidityMeasurement: {measuredValue: 5525}}
};

test('conversioni fra valori LipariOS e attributi Matter', () => {
	assert.equal(MATTER_CHANNELS.output.toMatter(true), true);
	assert.equal(MATTER_CHANNELS.power.toMatter(12.5), 12500);
	assert.deepEqual(MATTER_CHANNELS.energy.toMatter(3500), {energy: 3500000});
	assert.equal(MATTER_CHANNELS.temperature.toMatter(21.5), 2150);
	assert.equal(MATTER_CHANNELS.humidity.toMatter(55.25), 5525);
	assert.equal(MATTER_CHANNELS.battery.toMatter('low'), 2);

	// valori non validi: nessun valore fittizio
	assert.equal(MATTER_CHANNELS.power.toMatter('12'), null);
	assert.equal(MATTER_CHANNELS.battery.toMatter('pieno'), null);
	assert.equal(MATTER_CHANNELS.temperature.fromMatter(null), null);
	assert.equal(MATTER_CHANNELS.energy.fromMatter({energy: 3500000}), 3500);
	assert.equal(MATTER_CHANNELS.battery.fromMatter(0), 'high');
});

test('tipo proposto dai cluster del nodo', () => {
	assert.equal(proposeMatterType(plugStatus), 'METERED_SWITCH');
	assert.equal(proposeMatterType({'1': {onOff: {onOff: false}}}), 'SWITCH');
	// la batteria non serve per proporre il sensore
	assert.equal(proposeMatterType({'2': sensorStatus['2'], '3': sensorStatus['3']}), 'TEMPERATURE_HUMIDITY_SENSOR');
	assert.equal(proposeMatterType({'0': {basicInformation: {}}}), null);
});

test('canali di un nodo nativo: endpoint come componente, cluster mancante come errore', () => {
	const channels = matterEntityChannels('TEMPERATURE_HUMIDITY_SENSOR', sensorStatus);

	assert.deepEqual(
		channels.map(channel => [channel.position, channel.channelKey, channel.vendorComponent, channel.vendorProperty]),
		[
			[0, 'temperature', '2', 'temperatureMeasurement.measuredValue'],
			[1, 'humidity', '3', 'relativeHumidityMeasurement.measuredValue'],
			[2, 'battery', '1', 'powerSource.batChargeLevel']
		]
	);
	assert.equal(matterEntityChannels('SWITCH', plugStatus)[0].writable, true);
	assert.throws(() => matterEntityChannels('METERED_SWITCH', {'1': {onOff: {onOff: true}}}), /electricalPowerMeasurement/);
	assert.throws(() => matterEntityChannels('TV', plugStatus), /non ancora supportato/);
});

// dimmer con misura: OnOff e LevelControl sullo stesso endpoint, misure su un altro
const dimmerStatus = {
	'0': {basicInformation: {}},
	'1': {onOff: {onOff: true}, levelControl: {currentLevel: 127}},
	'2': {
		electricalPowerMeasurement: {activePower: 40000},
		electricalEnergyMeasurement: {cumulativeEnergyImported: {energy: 1000000}}
	}
};

test('luminosità del dimmer: percentuale LipariOS e livello Matter 1-254', () => {
	assert.equal(MATTER_CHANNELS.brightness.toMatter(100), 254);
	assert.equal(MATTER_CHANNELS.brightness.toMatter(50), 127);
	// 0 % diventa il minimo del cluster: con moveToLevelWithOnOff il dimmer si spegne
	assert.equal(MATTER_CHANNELS.brightness.toMatter(0), 1);
	assert.equal(MATTER_CHANNELS.brightness.fromMatter(254), 100);
	assert.equal(MATTER_CHANNELS.brightness.fromMatter(null), null);
	assert.equal(MATTER_CHANNELS.brightness.writable, true);
});

test('il dimmer si riconosce prima dello switch e salva i suoi canali', () => {
	assert.equal(proposeMatterType(dimmerStatus), 'METERED_DIMMER');
	assert.equal(proposeMatterType({'1': dimmerStatus['1']}), 'DIMMER');

	assert.deepEqual(
		matterEntityChannels('METERED_DIMMER', dimmerStatus)
			.map(channel => [channel.position, channel.channelKey, channel.kind, channel.vendorComponent]),
		[
			[0, 'output', 'STATE', '1'],
			[1, 'brightness', 'SETTING', '1'],
			[2, 'power', 'MEASUREMENT', '2'],
			[3, 'energy', 'MEASUREMENT', '2']
		]
	);
	assert.deepEqual(readMatterChannelStatus(matterEntityChannels('DIMMER', dimmerStatus)[1], dimmerStatus), {found: true, value: 50});
});

test('lettura dello stato del nodo con le conversioni Matter', () => {
	const [output, power, energy] = matterEntityChannels('METERED_SWITCH', plugStatus);

	assert.deepEqual(readMatterChannelStatus(output, plugStatus), {found: true, value: true});
	assert.deepEqual(readMatterChannelStatus(power, plugStatus), {found: true, value: 12.5});
	assert.deepEqual(readMatterChannelStatus(energy, plugStatus), {found: true, value: 3500});
	assert.deepEqual(readMatterChannelStatus(output, {'1': {}}), {found: false});
});

// robot aspirapolvere (cluster del DEEBOT T50 letti il 28/11, ridotti e con nomi di prova): tutto sull'endpoint 1
const robotStatus = (operationalState: number, currentPhase: number | null, currentArea: number | null, errorStateId: number) => ({
	'0': {basicInformation: {vendorName: 'Prova', productName: 'Robot'}},
	'1': {
		rvcRunMode: {supportedModes: [{label: 'Idle', mode: 0, modeTags: [{value: 16384}]}, {label: 'Cleaning', mode: 1, modeTags: [{value: 16385}]}], currentMode: 1},
		rvcCleanMode: {supportedModes: [{label: 'Vacuum & Mop', mode: 0, modeTags: [{value: 16386}]}, {label: 'Vacuum-Only', mode: 1, modeTags: [{value: 16385}]}], currentMode: 1},
		rvcOperationalState: {phaseList: ['Return', 'Wash Mop', 'General Clean'], currentPhase, operationalState, operationalError: {errorStateId}},
		serviceArea: {
			supportedAreas: [
				{areaId: 10, mapId: 1, areaInfo: {locationInfo: {locationName: 'Cucina', floorNumber: 0, areaType: 47}, landmarkInfo: null}},
				{areaId: 11, mapId: 1, areaInfo: {locationInfo: null, landmarkInfo: {landmarkTag: 6, relativePositionTag: null}}}
			],
			currentArea
		},
		powerSource: {batPercentRemaining: 164, batChargeLevel: 0}
	}
});

// valori dei canali del robot letti dallo stato del nodo, per chiave
const robotValues = (status: Record<string, any>): Record<string, unknown> => Object.fromEntries(
	matterEntityChannels('ROBOT_VACUUM', status)
		.map(channel => {
			const read = readMatterChannelStatus(channel, status);
			return [channel.channelKey, read.found ? read.value : 'assente'];
		})
);

test('robot aspirapolvere: tipo proposto e canali, solo cleaning e mode scrivibili', () => {
	assert.equal(proposeMatterType(robotStatus(1, 2, 10, 0)), 'ROBOT_VACUUM');

	assert.deepEqual(
		matterEntityChannels('ROBOT_VACUUM', robotStatus(1, 2, 10, 0))
			.map(channel => [channel.position, channel.channelKey, channel.kind, channel.writable, channel.vendorComponent, channel.vendorProperty]),
		[
			[0, 'cleaning', 'STATE', true, '1', 'rvcOperationalState.operationalState'],
			[1, 'mode', 'SETTING', true, '1', 'rvcCleanMode.currentMode'],
			[2, 'status', 'STATE', false, '1', 'rvcOperationalState.operationalState'],
			[3, 'battery_level', 'MEASUREMENT', false, '1', 'powerSource.batPercentRemaining'],
			[4, 'phase', 'STATE', false, '1', 'rvcOperationalState.currentPhase'],
			[5, 'error', 'STATE', false, '1', 'rvcOperationalState.operationalError'],
			[6, 'current_area', 'STATE', false, '1', 'serviceArea.currentArea']
		]
	);
	assert.throws(() => matterEntityChannels('ROBOT_VACUUM', {'1': {rvcOperationalState: {operationalState: 1}}}), /rvcCleanMode/);
});

test('robot aspirapolvere: nomi di stato, fase, errore, modo e stanza dallo stato del nodo', () => {
	// in pulizia in Cucina, fase General Clean, nessun errore
	assert.deepEqual(robotValues(robotStatus(1, 2, 10, 0)), {
		cleaning: true,
		mode: 'Vacuum-Only',
		status: 'Running',
		battery_level: 82,
		phase: 'General Clean',
		error: 'NoError',
		current_area: 'Cucina'
	});

	// sulla base, zona senza nome (resta l'id), senza fase, robot bloccato
	assert.deepEqual(robotValues(robotStatus(66, null, 11, 65)), {
		cleaning: false,
		mode: 'Vacuum-Only',
		status: 'Docked',
		battery_level: 82,
		phase: null,
		error: 'Stuck',
		current_area: '11'
	});

	// fuori da ogni stanza e in rientro alla base
	assert.equal(robotValues(robotStatus(64, 0, null, 0)).current_area, null);
	assert.equal(robotValues(robotStatus(64, 0, null, 0)).status, 'SeekingCharger');
	assert.equal(robotValues(robotStatus(64, 0, null, 0)).phase, 'Return');
});
