import {
	DeviceCatalogItem,
	SensorType,
	DeviceType, ZoneType, DeviceTipology, DeviceCategory, DeviceSmallType
} from './device.model';

import {
	DeviceEntityWriteSet,
	DeviceListChannel,
	DeviceListRow
} from './device.entity';
import {ShellyFamilyType} from "./shelly/shelly.device.models";
import {TuyaFamilyType} from "./tuya/tuya.device.model";
import {ZoneEntityType} from "../room/room.repository";
import {matterEntityChannels} from "./matter/matter.channels";
import {log} from "../../utils/utils";

const requiredText = (
	value: unknown,
	fieldName: string
): string => {
	const text = String(value ?? '').trim();
	
	if (!text) {
		throw new Error(`${fieldName} obbligatorio`);
	}
	
	return text;
};

const nullableText = (
	value: unknown
): string | null => {
	const text = String(value ?? '').trim();
	return text || null;
};

const shellyGeneration = (
	value: unknown
): number | null => {
	const text = String(value ?? '').trim();
	
	if (!text) {
		return null;
	}
	
	const match = text.match(/^(?:gen\s*)?(\d+)$/i);
	
	if (!match) {
		throw new Error(`Generazione Shelly non valida: ${text}`);
	}
	
	const generation = Number(match[1]);
	
	if (!Number.isInteger(generation) || generation < 1) {
		throw new Error(`Generazione Shelly non valida: ${text}`);
	}
	
	return generation;
};

const parseChannelLimit = (
	value: string | null
): number | string | boolean | null => {
	if (value === null) return null;

	try {
		const parsed = JSON.parse(value) as unknown;
		return typeof parsed === 'number'
			|| typeof parsed === 'string'
			|| typeof parsed === 'boolean'
			? parsed
			: null;
	} catch {
		return null;
	}
};

// array JSON di numeri di endpoint; vuoto se il testo manca o non è valido
const parseEndpointIds = (value: string | null): number[] => {
	try {
		const parsed = JSON.parse(value ?? '[]') as unknown;
		return Array.isArray(parsed) ? parsed.filter((item: unknown) => typeof item === 'number') : [];
	} catch {
		return [];
	}
};

// voce di catalogo del dispositivo: per uso se è indicato, altrimenti per tipo
const findCatalogItem = (
	deviceId: number,
	functionalType: string,
	usageValue: string | null,
	catalog: DeviceCatalogItem[]
): DeviceCatalogItem => {
	const usage = nullableText(usageValue)?.toUpperCase();
	const matches = usage
		? catalog.filter(item => (
			item.source === 'USAGE'
			&& item.id === usage
			&& item.compatibleTypes.includes(functionalType)
		))
		: catalog.filter(item => (
			item.source === 'TYPE'
			&& item.compatibleTypes.includes(functionalType)
		));

	if (matches.length !== 1) {
		throw new Error(
			`Catalogo incoerente per il dispositivo ${deviceId}: `
			+ `${matches.length} voci compatibili con ${functionalType}`
		);
	}

	return matches[0];
};

// costruisce il DeviceType da una riga già risolta e dai suoi canali ordinati
const buildDeviceType = (
	row: Omit<DeviceListRow, 'channelsJson' | 'zonesJson'>,
	channels: DeviceListChannel[],
	zones: ZoneType[],
	catalog: DeviceCatalogItem[]
): DeviceType => {
	const functionalType = requiredText(
		row.functionalType,
		`devices[${row.id}].functionalType`
	).toUpperCase();

	if (!row.typeId) {
		throw new Error(
			`Tipo ${functionalType} non presente nella tassonomia`
		);
	}

	if (!row.categoryId) {
		throw new Error(
			`Categoria ${row.typeCategory} non presente nella tassonomia`
		);
	}

	const catalogItem = findCatalogItem(row.id, functionalType, row.usage, catalog);
	// Il mapper resta puro: sarà l'adapter dell'integrazione a valorizzare i canali.
	const currentValues = channels.map(() => null);
	const lastTimes = channels.map(() => null);

	const device: DeviceType = {
		id: row.id,
		family: row.family,
		hardware: {
			id: row.externalId,
			name: row.productName ?? row.name,
			gen: row.generation === null ? '' : String(row.generation),
			config: {},
			status: {}
		},
		model: row.model ?? '',
		// senza riga in device_matter il dispositivo non ha ancora un'associazione Matter
		matter: row.matterMode
			? {
				id: row.id,
				mode: row.matterMode,
				nodeID: row.matterNodeId ?? '',
				fabricID: row.matterFabricId ?? '',
				endpiontIDs: parseEndpointIds(row.matterEndpointIdsJson),
				bridgeEndpiontIDs: parseEndpointIds(row.matterBridgeEndpointIdsJson)
			}
			: null,
		name: row.name,
		ip: row.ip ?? '',
		mac: row.mac ?? '',
		where: zones,
		onMap: row.onMap ?? '',
		description: row.description ?? '',
		signalStatus: 0,
		cloud: '',
		firmware: row.firmware ?? '',
		updateAvailability: {},
		productName: row.productName ?? '',
		hostName: row.hostName ?? '',
		availability: '',
		catalogItemId: catalogItem.id,
		type: {
			id: row.typeId,
			name: row.typeName ?? '',
			description: row.typeDescription ?? ''
		},
		category: {
			id: row.categoryId,
			name: row.categoryName ?? '',
			description: row.categoryDescription ?? ''
		},
		svgIcon: catalogItem.svgIcon ?? '',
		emoj: catalogItem.emojIcon ?? '',
		imgIcon: catalogItem.imgIcon ?? '',
		picture: '',
		channel: channels.map(channel => channel.channelKey),
		status: currentValues,
		lastTime: lastTimes,
		battery: null
	};

	if (row.categoryId === 'SENSOR' || row.categoryId === 'SENSOR_ACTUATOR') {
		const sensorDevice: SensorType = {
			...device,
			unit: channels.map(channel => channel.unit ?? ''),
			value: currentValues,
			minThreshold: channels.map(channel => (
				parseChannelLimit(channel.minValueJson)
			)),
			maxThreshold: channels.map(channel => (
				parseChannelLimit(channel.maxValueJson)
			))
		};

		return sensorDevice;
	}

	return device;
};

// canali della riga, già ordinati dalla query
export const deviceRowChannels = (
	row: DeviceListRow
): DeviceListChannel[] => (
	JSON.parse(row.channelsJson) as DeviceListChannel[]
);

// zone del dispositivo lette da zones.device_list; [] se non è in nessuna zona
export const deviceRowZones = (
		row: DeviceListRow
): ZoneType[] => (
		(JSON.parse(row.zonesJson ?? '[]') as ZoneEntityType[])
			.map((zone: ZoneEntityType) => ({
				id: zone.id,
				name: zone.name,
				picture: zone.picture ?? '',
				device_list: zone.device_list ?? '',
				on_map: zone.on_map ?? undefined
		}))
);

// canale senza posizione: la assegna deviceTypeToEntities; il componente è quello del tipo, salvo i canali
// che ne indicano uno proprio (es. lo Shelly EM, con relè e due pinze su componenti diversi)
type DeviceChannelTemplate = Omit<DeviceEntityWriteSet['channels'][number], 'position' | 'vendorComponent'> & {
	vendorComponent?: string;
};

const OUTPUT_CHANNEL: DeviceChannelTemplate = {
	channelKey: 'output',
	kind: 'STATE',
	valueType: 'BOOLEAN',
	unit: null,
	readable: true,
	writable: true,
	vendorProperty: 'output',
	minValueJson: null,
	maxValueJson: null
};

// luminosità 0-100: SETTING e non STATE, perché i timer accendono e spengono i soli canali STATE
const BRIGHTNESS_CHANNEL: DeviceChannelTemplate = {
	channelKey: 'brightness',
	kind: 'SETTING',
	valueType: 'NUMBER',
	unit: '%',
	readable: true,
	writable: true,
	vendorProperty: 'brightness',
	minValueJson: '0',
	maxValueJson: '100'
};

const POWER_CHANNEL: DeviceChannelTemplate = {
	channelKey: 'power',
	kind: 'MEASUREMENT',
	valueType: 'NUMBER',
	unit: 'W',
	readable: true,
	writable: false,
	vendorProperty: 'apower',
	minValueJson: null,
	maxValueJson: null
};

const ENERGY_CHANNEL: DeviceChannelTemplate = {
	channelKey: 'energy',
	kind: 'MEASUREMENT',
	valueType: 'NUMBER',
	unit: 'Wh',
	readable: true,
	writable: false,
	vendorProperty: 'aenergy.total',
	minValueJson: null,
	maxValueJson: null
};

// movimento della tapparella (Cover `state`): open, closed, opening, closing, stopped o calibrating; in sola lettura
const CURTAIN_MOVEMENT_CHANNEL: DeviceChannelTemplate = {
	channelKey: 'movement',
	kind: 'SETTING',
	valueType: 'STRING',
	unit: null,
	readable: true,
	writable: false,
	vendorProperty: 'state',
	minValueJson: null,
	maxValueJson: null
};

// posizione 0-100 (0 chiusa, 100 aperta), comandabile con Cover.GoToPosition; Shelly la riporta solo dopo la
// calibrazione (`pos_control`), altrimenti il canale resta null
const CURTAIN_POSITION_CHANNEL: DeviceChannelTemplate = {
	channelKey: 'position',
	kind: 'SETTING',
	valueType: 'NUMBER',
	unit: '%',
	readable: true,
	writable: true,
	vendorProperty: 'current_pos',
	minValueJson: '0',
	maxValueJson: '100'
};

// uscita switch:<n> che manda l'impulso al relè del motore (apertura sulla 0, chiusura sulla 1): lo Shelly la spegne
// da solo dopo 0,5 s (auto_off impostato alla registrazione). STATE come l'output di uno switch (decisione di Vito
// del 25/10): i timer comandano entrambi i canali, POWER:ON dà l'impulso e POWER:OFF trova l'uscita già spenta
const relayCurtainPulseChannel = (channelKey: string, index: number): DeviceChannelTemplate => ({
	channelKey: channelKey,
	kind: 'STATE',
	valueType: 'BOOLEAN',
	unit: null,
	readable: true,
	writable: true,
	vendorComponent: 'switch:'+ index,
	vendorProperty: 'output',
	minValueJson: null,
	maxValueJson: null
});

// misure di una uscita switch:<n> della tapparella tramite relè
const relayCurtainMeterChannels = (index: number): DeviceChannelTemplate[] => ([
	{...POWER_CHANNEL, channelKey: 'power_'+ index, vendorComponent: 'switch:'+ index},
	{...ENERGY_CHANNEL, channelKey: 'energy_'+ index, vendorComponent: 'switch:'+ index}
]);

// ingresso digitale input:<n> (Shelly i4): stato in sola lettura, quindi i timer non lo toccano;
// con l'ingresso configurato come pulsante Shelly non riporta lo stato e il canale resta null
const shellyInputChannel = (index: number): DeviceChannelTemplate => ({
	channelKey: 'input_'+ index,
	kind: 'STATE',
	valueType: 'BOOLEAN',
	unit: null,
	readable: true,
	writable: false,
	vendorComponent: 'input:'+ index,
	vendorProperty: 'state',
	minValueJson: null,
	maxValueJson: null
});

// Shelly: componente RPC e canali di ogni tipo funzionale supportato.
// Un nuovo tipo si aggiunge qui, senza toccare deviceTypeToEntities
const SHELLY_TYPE_CHANNELS: Record<string, {component: string; channels: DeviceChannelTemplate[]}> = {
	SWITCH: {component: 'switch:0', channels: [OUTPUT_CHANNEL]},
	METERED_SWITCH: {component: 'switch:0', channels: [OUTPUT_CHANNEL, POWER_CHANNEL, ENERGY_CHANNEL]},
	DIMMER: {component: 'light:0', channels: [OUTPUT_CHANNEL, BRIGHTNESS_CHANNEL]},
	METERED_DIMMER: {component: 'light:0', channels: [OUTPUT_CHANNEL, BRIGHTNESS_CHANNEL, POWER_CHANNEL, ENERGY_CHANNEL]},
	// Shelly i4 Gen3 (decisione di Vito del 24/10): i quattro ingressi, ognuno sul proprio componente
	BINARY_STATE_SENSOR: {
		component: 'input:0',
		channels: [
			shellyInputChannel(0),
			shellyInputChannel(1),
			shellyInputChannel(2),
			shellyInputChannel(3)
		]
	},
	// tapparella con misura (Shelly 2PM in modalità cover): né movimento né posizione sono STATE, così i timer,
	// che accendono e spengono i soli canali STATE, non la comandano con POWER:ON/OFF
	METERED_CURTAIN: {
		component: 'cover:0',
		channels: [
			CURTAIN_MOVEMENT_CHANNEL,
			CURTAIN_POSITION_CHANNEL,
			POWER_CHANNEL,
			ENERGY_CHANNEL
		]
	},
	// tapparella tramite relè a due ingressi (decisione di Vito del 25/10): Shelly 2PM in profilo switch, ogni uscita
	// dà un impulso come un pulsante; la posizione non è nota
	RELAY_CURTAIN: {
		component: 'switch:0',
		channels: [
			relayCurtainPulseChannel('open', 0),
			relayCurtainPulseChannel('close', 1)
		]
	},
	METERED_RELAY_CURTAIN: {
		component: 'switch:0',
		channels: [
			relayCurtainPulseChannel('open', 0),
			relayCurtainPulseChannel('close', 1),
			...relayCurtainMeterChannels(0),
			...relayCurtainMeterChannels(1)
		]
	}
};

// tipi della tapparella tramite relè: alla registrazione lo Shelly passa al profilo switch con le uscite a impulso
export const SHELLY_RELAY_CURTAIN_TYPES: string[] = ['RELAY_CURTAIN', 'METERED_RELAY_CURTAIN'];

// Shelly EM di prima generazione: misure di una pinza (emeter<n>, da shellies/<id>/emeter/<n>/<misura>);
// l'energia è `total` in Wh (il topic `energy` dei Gen1 è un contatore in watt-minuto)
const gen1EmeterChannels = (index: number): DeviceChannelTemplate[] => ([
	{
		channelKey: 'power_'+ index,
		kind: 'MEASUREMENT',
		valueType: 'NUMBER',
		unit: 'W',
		readable: true,
		writable: false,
		vendorComponent: 'emeter'+ index,
		vendorProperty: 'power',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'energy_'+ index,
		kind: 'MEASUREMENT',
		valueType: 'NUMBER',
		unit: 'Wh',
		readable: true,
		writable: false,
		vendorComponent: 'emeter'+ index,
		vendorProperty: 'total',
		minValueJson: null,
		maxValueJson: null
	}
]);

// Shelly di prima generazione: componenti senza ':' (sensor, relay<n>, emeter<n>) con le misure come proprietà,
// negli stessi nomi delle rotte shellies/<id>/...
const SHELLY_GEN1_TYPE_CHANNELS: Record<string, {component: string; channels: DeviceChannelTemplate[]}> = {
	// Shelly EM (decisione di Vito del 22/10): relè e tutte e due le pinze; la tensione è unica, letta dalla pinza 0
	POWER_METER: {
		component: 'relay0',
		channels: [
			OUTPUT_CHANNEL,
			...gen1EmeterChannels(0),
			{
				channelKey: 'voltage',
				kind: 'MEASUREMENT',
				valueType: 'NUMBER',
				unit: 'V',
				readable: true,
				writable: false,
				vendorComponent: 'emeter0',
				vendorProperty: 'voltage',
				minValueJson: null,
				maxValueJson: null
			},
			...gen1EmeterChannels(1)
		]
	},
	TEMPERATURE_HUMIDITY_SENSOR: {
		component: 'sensor',
		channels: [
			{
				channelKey: 'temperature',
				kind: 'MEASUREMENT',
				valueType: 'NUMBER',
				unit: '°C',
				readable: true,
				writable: false,
				vendorProperty: 'temperature',
				minValueJson: null,
				maxValueJson: null
			},
			{
				channelKey: 'humidity',
				kind: 'MEASUREMENT',
				valueType: 'NUMBER',
				unit: '%',
				readable: true,
				writable: false,
				vendorProperty: 'humidity',
				minValueJson: null,
				maxValueJson: null
			},
			{
				channelKey: 'battery',
				kind: 'MEASUREMENT',
				valueType: 'NUMBER',
				unit: '%',
				readable: true,
				writable: false,
				vendorProperty: 'battery',
				minValueJson: null,
				maxValueJson: null
			}
		]
	}
};

// climatizzatore (thing model del Toyotomi del 24/10, categoria `kt`): i campi di ClimaType più la temperatura
// ambiente; i limiti sono già scalati (temp_set 160-310 con scale 1); l'umidità del modello vale sempre 0 e resta fuori
// Stessi canali per AIR_CONDITIONER (attuatore) e SENSING_AIR_CONDITIONER (attuatore con la temperatura ambiente)
const TUYA_AIR_CONDITIONER_CHANNELS: DeviceChannelTemplate[] = [
	{
		channelKey: 'output',
		kind: 'STATE',
		valueType: 'BOOLEAN',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'Power',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'mode',
		kind: 'SETTING',
		valueType: 'STRING',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'mode',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'target_temperature',
		kind: 'SETTING',
		valueType: 'NUMBER',
		unit: '°C',
		readable: true,
		writable: true,
		vendorProperty: 'temp_set',
		minValueJson: '16',
		maxValueJson: '31'
	},
	{
		channelKey: 'fan',
		kind: 'SETTING',
		valueType: 'STRING',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'windspeed',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'air_flow_vertical',
		kind: 'SETTING',
		valueType: 'STRING',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'up_down_sweep',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'air_flow_horizontal',
		kind: 'SETTING',
		valueType: 'STRING',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'left_right_sweep',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'temperature',
		kind: 'MEASUREMENT',
		valueType: 'NUMBER',
		unit: '°C',
		readable: true,
		writable: false,
		vendorProperty: 'temp_current',
		minValueJson: null,
		maxValueJson: null
	},
	// posizioni fisse delle alette (prova del 24/10): '0' quando le alette oscillano, altrimenti la posizione
	// scelta nell'app (1-5); in coda per non spostare i canali dei climatizzatori già registrati
	{
		channelKey: 'air_flow_vertical_position',
		kind: 'SETTING',
		valueType: 'STRING',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'up_down_freeze',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'air_flow_horizontal_position',
		kind: 'SETTING',
		valueType: 'STRING',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'left_right_freeze',
		minValueJson: null,
		maxValueJson: null
	}
];

// termostato (thing model del 15/11, categoria `wk`, modulo WBR3): accensione, modo, temperatura impostata e ambiente,
// relè in riscaldamento. Il thing model accetta temp_set 0,5-122 perché vale anche in °F: i limiti sono quelli del
// termostato (set_temp_min 5 e set_temp_max 35). Restano fuori blocco tasti, vacanza, protezioni e programmi
const TUYA_THERMOSTAT_CHANNELS: DeviceChannelTemplate[] = [
	{
		channelKey: 'output',
		kind: 'STATE',
		valueType: 'BOOLEAN',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'Power',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'mode',
		kind: 'SETTING',
		valueType: 'STRING',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'Mode',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'target_temperature',
		kind: 'SETTING',
		valueType: 'NUMBER',
		unit: '°C',
		readable: true,
		writable: true,
		vendorProperty: 'temp_set',
		minValueJson: '5',
		maxValueJson: '35'
	},
	{
		channelKey: 'temperature',
		kind: 'MEASUREMENT',
		valueType: 'NUMBER',
		unit: '°C',
		readable: true,
		writable: false,
		vendorProperty: 'temp_current',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'heating',
		kind: 'STATE',
		valueType: 'BOOLEAN',
		unit: null,
		readable: true,
		writable: false,
		vendorProperty: 'Heating_state',
		minValueJson: null,
		maxValueJson: null
	}
];

// robot aspirapolvere (thing model del MEDION S10 SW MD19601 del 21/11, categoria `sd`): accensione, avvio e pausa della
// pulizia, modo (chargego lo manda alla base), aspirazione, stato e batteria. La batteria in % va su battery_level perché
// battery è il livello high/middle/low del sensore T&H, letto così anche dal Bridge Matter. I valori di status ("0"-"6")
// sono da osservare; restano fuori guida manuale, ricerca del robot, area e tempo di pulizia, errori e mappa
const TUYA_ROBOT_VACUUM_CHANNELS: DeviceChannelTemplate[] = [
	{
		channelKey: 'output',
		kind: 'STATE',
		valueType: 'BOOLEAN',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'power',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'cleaning',
		kind: 'STATE',
		valueType: 'BOOLEAN',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'power_go',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'mode',
		kind: 'SETTING',
		valueType: 'STRING',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'mode',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'suction',
		kind: 'SETTING',
		valueType: 'STRING',
		unit: null,
		readable: true,
		writable: true,
		vendorProperty: 'suction',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'status',
		kind: 'STATE',
		valueType: 'STRING',
		unit: null,
		readable: true,
		writable: false,
		vendorProperty: 'status',
		minValueJson: null,
		maxValueJson: null
	},
	{
		channelKey: 'battery_level',
		kind: 'MEASUREMENT',
		valueType: 'NUMBER',
		unit: '%',
		readable: true,
		writable: false,
		vendorProperty: 'electricity_left',
		minValueJson: null,
		maxValueJson: null
	}
];

// Tuya: niente componente indicizzato, il canale è il solo `code` del data point
const TUYA_TYPE_CHANNELS: Record<string, DeviceChannelTemplate[]> = {
	TEMPERATURE_HUMIDITY_SENSOR: [
		{
			channelKey: 'temperature',
			kind: 'MEASUREMENT',
			valueType: 'NUMBER',
			unit: '°C',
			readable: true,
			writable: false,
			vendorProperty: 'temp_current',
			minValueJson: null,
			maxValueJson: null
		},
		{
			channelKey: 'humidity',
			kind: 'MEASUREMENT',
			valueType: 'NUMBER',
			unit: '%',
			readable: true,
			writable: false,
			vendorProperty: 'humidity_value',
			minValueJson: null,
			maxValueJson: null
		},
		{
			channelKey: 'battery',
			kind: 'MEASUREMENT',
			valueType: 'STRING',
			unit: null,
			readable: true,
			writable: false,
			vendorProperty: 'battery_state',
			minValueJson: null,
			maxValueJson: null
		}
	],
	AIR_CONDITIONER: TUYA_AIR_CONDITIONER_CHANNELS,
	SENSING_AIR_CONDITIONER: TUYA_AIR_CONDITIONER_CHANNELS,
	THERMOSTAT: TUYA_THERMOSTAT_CHANNELS,
	ROBOT_VACUUM: TUYA_ROBOT_VACUUM_CHANNELS
};

// misura numerica di sola lettura dello snapshot Solis (vendorProperty è la proprietà dello snapshot)
const solisMeasurementChannel = (channelKey: string, unit: string, vendorProperty: string): DeviceChannelTemplate => ({
	channelKey,
	kind: 'MEASUREMENT',
	valueType: 'NUMBER',
	unit,
	readable: true,
	writable: false,
	vendorProperty,
	minValueJson: null,
	maxValueJson: null
});

// Solis: niente componenti, i canali sono proprietà dello snapshot letto via Modbus. Segni:
// batteria positiva in carica e negativa in scarica, rete positiva in prelievo e negativa in immissione
const SOLIS_TYPE_CHANNELS: Record<string, DeviceChannelTemplate[]> = {
	SOLAR_SYSTEM_MONITOR: [
		solisMeasurementChannel('pv_power', 'W', 'pvPower'),
		solisMeasurementChannel('battery_power', 'W', 'batteryPower'),
		solisMeasurementChannel('battery_soc', '%', 'batterySoc'),
		solisMeasurementChannel('load_power', 'W', 'loadPower'),
		solisMeasurementChannel('grid_power', 'W', 'gridPower')
	]
};

// canali da scrivere: la posizione è l'ordine nella tabella, il componente è quello del tipo
const buildEntityChannels = (
	templates: DeviceChannelTemplate[],
	vendorComponent: string | null
): DeviceEntityWriteSet['channels'] => (
	templates
		.map((template: DeviceChannelTemplate, position: number) => ({
			...template,
			position,
			vendorComponent: template.vendorComponent ?? vendorComponent
		}))
);

// riga di get-device-list.sql -> DeviceType
export const deviceRowToDeviceType = (
	row: DeviceListRow,
	catalog: DeviceCatalogItem[]
): DeviceType => (
	buildDeviceType(row, deviceRowChannels(row), deviceRowZones(row), catalog)
);

export const deviceTypeToEntities = (
	device: DeviceType,
	catalogItem: DeviceCatalogItem
): DeviceEntityWriteSet => {
	const catalogItemId = requiredText(
		device.catalogItemId,
		'catalogItemId'
	).toUpperCase();
	
	const functionalType = requiredText(
		device.type?.id,
		'type.id'
	).toUpperCase();
	
	if (catalogItem.id !== catalogItemId) {
		throw new Error(
			`La voce di catalogo ${catalogItemId} non corrisponde a ${catalogItem.id}`
		);
	}
	
	if (!catalogItem.compatibleTypes.includes(functionalType)) {
		throw new Error(
			`Il tipo ${functionalType} non è compatibile con ${catalogItemId}`
		);
	}
	
	const family = requiredText(
		device.family,
		'family'
	).toLowerCase();
	
	let currentHardware: any;
	const shellyHardware = device.hardware as ShellyFamilyType;
	const tuyaHardware = device.hardware as TuyaFamilyType;
	
	
	log('dentro deviceType to Entity');
	log(device);
	
	let channels: DeviceEntityWriteSet['channels'] = [];
	let shellyComponent: string | null = null;
	
	switch( family ) {
		case 'shelly':
			
			currentHardware = {
				family,
					integration: family,
					externalId: requiredText(
					shellyHardware.id,
					'hardware.id'
				),
				mac: requiredText(device.mac, 'mac').toUpperCase(),
				model: requiredText(device.model, 'model'),
				generation: shellyGeneration(shellyHardware.gen),
				lastKnownAddress: requiredText(device.ip, 'ip'),
				firmware: nullableText(device.firmware),
				productName: nullableText(device.productName),
				hostName: nullableText(device.hostName)
			};
			
			let shellyType = currentHardware.generation === 1
				? SHELLY_GEN1_TYPE_CHANNELS[functionalType]
				: SHELLY_TYPE_CHANNELS[functionalType]
			;
			if( !shellyType ) {
				throw new Error(`Tipo Dispositivo non ancora supportato per Shelly: ${functionalType}`);
			}
			shellyComponent = shellyType.component;
			channels = buildEntityChannels(shellyType.channels, shellyType.component);
			
			break;
		case 'tuya':
			
			currentHardware = {
				family,
				integration: family,
				externalId: requiredText(
					tuyaHardware.id,
					'hardware.id'
				),
				mac: nullableText(device.mac)?.toUpperCase() ?? null,
				model: nullableText(device.model || device.productName),
				generation: null, // Tuya non ha generazioni; lo schema accetta NULL o >= 1
				lastKnownAddress: nullableText(device.ip),
				firmware: nullableText(device.firmware),
				productName: nullableText(device.productName),
				hostName: nullableText(device.hostName)
			};
			
			let tuyaChannels = TUYA_TYPE_CHANNELS[functionalType];
			if( !tuyaChannels ) {
				throw new Error(`Tipo Dispositivo non ancora supportato per Tuya: ${functionalType}`);
			}
			channels = buildEntityChannels(tuyaChannels, null);
			
			break;
		case 'matter':

			// nodo nativo: l'id è il node ID nella fabric LipariOS, l'indirizzo è l'ultimo noto
			currentHardware = {
				family,
				integration: family,
				externalId: requiredText(
					(device.hardware as {id?: unknown})?.id,
					'hardware.id'
				),
				mac: nullableText(device.mac)?.toUpperCase() ?? null,
				model: nullableText(device.model || device.productName),
				generation: null,
				lastKnownAddress: nullableText(device.ip),
				firmware: nullableText(device.firmware),
				productName: nullableText(device.productName),
				hostName: nullableText(device.hostName)
			};
			
			// i canali dipendono dagli endpoint del nodo, letti nello stato già preso dal controller
			channels = matterEntityChannels(functionalType, device.hardware?.status);

			break;
		case 'solis':
			
			// inverter via Modbus: l'id è il numero di serie letto alla registrazione, l'indirizzo è obbligatorio
			currentHardware = {
				family,
				integration: family,
				externalId: requiredText(
					(device.hardware as {id?: unknown})?.id,
					'hardware.id'
				),
				mac: nullableText(device.mac)?.toUpperCase() ?? null,
				model: nullableText(device.model),
				generation: null,
				lastKnownAddress: requiredText(device.ip, 'ip'),
				firmware: nullableText(device.firmware),
				productName: nullableText(device.productName),
				hostName: nullableText(device.hostName)
			};
			
			let solisChannels = SOLIS_TYPE_CHANNELS[functionalType];
			if( !solisChannels ) {
				throw new Error(`Tipo Dispositivo non ancora supportato per Solis: ${functionalType}`);
			}
			channels = buildEntityChannels(solisChannels, null);
			
			break;
		default:
			throw new Error(`Famiglia non ancora supportata dal mapper: ${family}`);
	}
	
	
	return {
		logicalDevice: {
			name: requiredText(device.name, 'name'),
			description: nullableText(device.description),
			functionalType,
			usage: catalogItem.source === 'USAGE'
				? catalogItem.id
				: null,
			onMap: nullableText(device.onMap)
		},
		
		hardware: currentHardware,
		
		binding: {
			component: shellyComponent
		},
		
		channels
	};
};

export const deviceTypeToSmallType = (device: DeviceType): DeviceSmallType => ({
	id: device.id,
	family: device.family,
	name: device.name,
	ip: device.ip,
	mac: device.mac,
	where: device.where,
	signalStatus: device.signalStatus,
	catalogItemId: device.catalogItemId,
	type: device.type,
	category: device.category,
	svgIcon: device.svgIcon,
	emoj: device.emoj,
	imgIcon: device.imgIcon,
	channel: device.channel,
	status: device.status,
	lastTime: device.lastTime
});
