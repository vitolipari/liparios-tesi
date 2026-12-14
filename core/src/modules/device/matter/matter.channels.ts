import {DeviceEntityWriteSet} from '../device.entity';
import {DeviceChannelStatusRead, DeviceStatusChannel, readPropertyPath} from '../device.utils';
import {getLastElementOr, isRecord} from '../../../utils/utils';

// matter.js con require, come nel Bridge: nomi degli stati e degli errori dei robot e etichetta del modo di pulizia
const {RvcOperationalState, RvcRunMode} = require('@matter/main/clusters');

type MatterChannel = DeviceEntityWriteSet['channels'][number] & {
	// cluster (id della behavior di matter.js) e attributo che portano il valore del canale
	behavior: string;
	attribute: string;
	// conversione fra il valore LipariOS e quello Matter, null se il valore non è valido;
	// fromMatter riceve anche l'intero cluster, per i nomi che il robot dà in un altro attributo (fasi, modi, stanze)
	toMatter: (value: unknown) => unknown;
	fromMatter: (value: unknown, cluster?: Record<string, any>) => number | string | boolean | null;
};

const BATTERY_LEVELS: string[] = ['high', 'middle', 'low'];

// valori dei cluster dei robot usati da act(): etichetta del modo Cleaning del Run Mode e stato «in pausa»
export const RVC_CLEANING_MODE_TAG: number = RvcRunMode.ModeTag.Cleaning;
export const RVC_PAUSED_STATE: number = RvcOperationalState.OperationalState.Paused;

const isNumber = (value: unknown): value is number => (
	typeof value === 'number' && Number.isFinite(value)
);

// moltiplica per factor e arrotonda: le misure Matter sono intere (mW, mWh, centesimi)
const scaledToMatter = (factor: number) => (value: unknown): number | null => (
	isNumber(value) ? Math.round(value * factor) : null
);

const scaledFromMatter = (factor: number) => (value: unknown): number | null => (
	(isNumber(value) || typeof value === 'bigint') ? Number(value) / factor : null
);

// percentuale LipariOS -> livello Matter: 1 è il minimo del cluster, 254 il massimo
export const percentToMatterLevel = (percent: number): number => (
	Math.min(254, Math.max(1, Math.round(percent * 254 / 100)))
);

const channel = (
	channelKey: string,
	kind: 'STATE' | 'SETTING' | 'MEASUREMENT',
	valueType: 'BOOLEAN' | 'NUMBER' | 'STRING',
	unit: string | null,
	behavior: string,
	attribute: string,
	toMatter: MatterChannel['toMatter'],
	fromMatter: MatterChannel['fromMatter']
): MatterChannel => ({
	position: 0,
	channelKey,
	kind,
	valueType,
	unit,
	readable: true,
	writable: kind !== 'MEASUREMENT',
	vendorComponent: null,
	vendorProperty: `${behavior}.${attribute}`,
	minValueJson: null,
	maxValueJson: null,
	behavior,
	attribute,
	toMatter,
	fromMatter
});

// Corrispondenza approvata da Vito il 20/10 fra le chiavi dei canali LipariOS e i cluster Matter
// (brightness aggiunto il 22/10, su sua richiesta).
// La usano il Bridge (valore -> Matter) e i nodi nativi (Matter -> valore e canali salvati).
export const MATTER_CHANNELS: Record<string, MatterChannel> = {
	output: channel(
		'output', 'STATE', 'BOOLEAN', null, 'onOff', 'onOff',
		(value: unknown) => value === true,
		(value: unknown) => typeof value === 'boolean' ? value : null
	),
	// luminosità: 0-100 % in LipariOS, 1-254 nel cluster LevelControl (SETTING come nel mapper Shelly)
	brightness: channel(
		'brightness', 'SETTING', 'NUMBER', '%', 'levelControl', 'currentLevel',
		(value: unknown) => isNumber(value) ? percentToMatterLevel(value) : null,
		(value: unknown) => isNumber(value) ? Math.round(value * 100 / 254) : null
	),
	power: channel(
		'power', 'MEASUREMENT', 'NUMBER', 'W', 'electricalPowerMeasurement', 'activePower',
		scaledToMatter(1000), scaledFromMatter(1000)
	),
	energy: channel(
		'energy', 'MEASUREMENT', 'NUMBER', 'Wh', 'electricalEnergyMeasurement', 'cumulativeEnergyImported',
		(value: unknown) => isNumber(value) ? {energy: Math.round(value * 1000)} : null,
		(value: unknown) => isRecord(value) ? scaledFromMatter(1000)(value.energy) : null
	),
	temperature: channel(
		'temperature', 'MEASUREMENT', 'NUMBER', '°C', 'temperatureMeasurement', 'measuredValue',
		scaledToMatter(100), scaledFromMatter(100)
	),
	humidity: channel(
		'humidity', 'MEASUREMENT', 'NUMBER', '%', 'relativeHumidityMeasurement', 'measuredValue',
		scaledToMatter(100), scaledFromMatter(100)
	),
	// livello di carica: high/middle/low come i sensori Tuya, Ok/Warning/Critical in Matter
	battery: channel(
		'battery', 'MEASUREMENT', 'STRING', null, 'powerSource', 'batChargeLevel',
		(value: unknown) => BATTERY_LEVELS.includes(String(value)) ? BATTERY_LEVELS.indexOf(String(value)) : null,
		(value: unknown) => isNumber(value) ? BATTERY_LEVELS[value] ?? null : null
	),

	// Robot aspirapolvere (Ecovacs DEEBOT T50 OMNI Gen3, letto il 28/11; Vito: «Base e letture»): stesse chiavi del
	// Medion Tuya, così timer e dettaglio della PWA restano quelli. I comandi su cleaning e mode li traduce act()
	// nei comandi dei cluster dei robot; il Bridge non pubblica il robot, quindi toMatter non serve e dà null

	// in pulizia quando lo stato operativo è Running
	cleaning: channel(
		'cleaning', 'STATE', 'BOOLEAN', null, 'rvcOperationalState', 'operationalState',
		() => null,
		(value: unknown) => isNumber(value) ? value === RvcOperationalState.OperationalState.Running : null
	),
	// modo di pulizia con l'etichetta del robot (Vacuum & Mop, Vacuum-Only…); SET:chargego lo manda alla base
	mode: channel(
		'mode', 'SETTING', 'STRING', null, 'rvcCleanMode', 'currentMode',
		() => null,
		(value: unknown, cluster?: Record<string, any>) => (
			(cluster?.supportedModes ?? [])
				.filter((mode: any) => mode.mode === value)
				.map((mode: any) => ''+ mode.label)
				.reduce(getLastElementOr, null)
		)
	),
	// stato operativo con il nome di Matter: Stopped, Running, Paused, Error, SeekingCharger, Charging, Docked
	status: {
		...channel(
			'status', 'STATE', 'STRING', null, 'rvcOperationalState', 'operationalState',
			() => null,
			(value: unknown) => isNumber(value) ? (RvcOperationalState.OperationalState[value] ?? ''+ value) : null
		),
		writable: false
	},
	// percentuale della batteria: Matter la dà in mezzi punti, da 0 a 200
	battery_level: channel(
		'battery_level', 'MEASUREMENT', 'NUMBER', '%', 'powerSource', 'batPercentRemaining',
		() => null,
		(value: unknown) => isNumber(value) ? Math.round(value / 2) : null
	),
	// fase con il nome del robot (General Clean, Wash Mop, Return…), presa da phaseList
	phase: {
		...channel(
			'phase', 'STATE', 'STRING', null, 'rvcOperationalState', 'currentPhase',
			() => null,
			(value: unknown, cluster?: Record<string, any>) => (
				(isNumber(value) && Array.isArray(cluster?.phaseList)) ? (cluster.phaseList[value] ?? null) : null
			)
		),
		writable: false
	},
	// errore con il nome di Matter (NoError, Stuck, DustBinFull…); un errore del produttore con la sua etichetta
	error: {
		...channel(
			'error', 'STATE', 'STRING', null, 'rvcOperationalState', 'operationalError',
			() => null,
			(value: unknown) => (
				(isRecord(value) && isNumber(value.errorStateId))
					? (RvcOperationalState.ErrorState[value.errorStateId] ?? value.errorStateLabel ?? ''+ value.errorStateId)
					: null
			)
		),
		writable: false
	},
	// stanza in cui si trova il robot, con il nome della mappa; senza nome (zone vicino a un mobile) resta l'id
	current_area: {
		...channel(
			'current_area', 'STATE', 'STRING', null, 'serviceArea', 'currentArea',
			() => null,
			(value: unknown, cluster?: Record<string, any>) => (
				isNumber(value)
					? (cluster?.supportedAreas ?? [])
						.filter((area: any) => area.areaId === value)
						.map((area: any) => area.areaInfo?.locationInfo?.locationName ?? ''+ value)
						.reduce(getLastElementOr, ''+ value)
					: null
			)
		),
		writable: false
	}
};

// canali di un nodo nativo per tipo: solo i tipi che il Core sa già registrare
const MATTER_TYPE_CHANNELS: Record<string, string[]> = {
	SWITCH: ['output'],
	METERED_SWITCH: ['output', 'power', 'energy'],
	DIMMER: ['output', 'brightness'],
	METERED_DIMMER: ['output', 'brightness', 'power', 'energy'],
	TEMPERATURE_HUMIDITY_SENSOR: ['temperature', 'humidity', 'battery'],
	ROBOT_VACUUM: ['cleaning', 'mode', 'status', 'battery_level', 'phase', 'error', 'current_area']
};

// primo endpoint del nodo che ha il cluster, null se manca
const endpointWith = (status: Record<string, any>, behavior: string): string | null => (
	Object.keys(status).find((endpoint: string) => (
		endpoint !== '0' && isRecord(status[endpoint]) && isRecord(status[endpoint][behavior])
	)) ?? null
);

// Tipo proposto per un nodo appena commissionato, dai cluster che espone; null se nessun tipo gestito
export const proposeMatterType = (status: Record<string, any>): string | null => (
	// i dimmer prima degli switch: hanno anche il cluster OnOff e verrebbero presi per switch
	['ROBOT_VACUUM', 'METERED_DIMMER', 'DIMMER', 'METERED_SWITCH', 'SWITCH', 'TEMPERATURE_HUMIDITY_SENSOR'].find((type: string) => (
		MATTER_TYPE_CHANNELS[type]
			.filter((key: string) => key !== 'battery')
			.every((key: string) => endpointWith(status, MATTER_CHANNELS[key].behavior) !== null)
	)) ?? null
);

// Canali da salvare per un nodo nativo: il componente è il numero dell'endpoint che ha il cluster.
// La batteria è facoltativa; ogni altro cluster mancante rende il tipo non compatibile con il nodo
export const matterEntityChannels = (
	functionalType: string,
	status: unknown
): DeviceEntityWriteSet['channels'] => {
	const keys = MATTER_TYPE_CHANNELS[functionalType];
	const snapshot = isRecord(status) ? status : {};

	if (!keys) {
		throw new Error(`Tipo ${functionalType} non ancora supportato per i dispositivi Matter`);
	}

	return keys
		.map((key: string) => ({key, endpoint: endpointWith(snapshot, MATTER_CHANNELS[key].behavior)}))
		.filter(({key, endpoint}) => {
			if (endpoint === null && key !== 'battery') {
				throw new Error(`Il tipo ${functionalType} non è compatibile con il nodo Matter: manca il cluster ${MATTER_CHANNELS[key].behavior}`);
			}
			return endpoint !== null;
		})
		.map(({key, endpoint}, position: number) => {
			const {behavior, attribute, toMatter, fromMatter, ...entity} = MATTER_CHANNELS[key];
			return {...entity, position, vendorComponent: endpoint};
		});
};

// lettura di un canale dallo stato del nodo: { "<endpoint>": { "<cluster>": { attributo } } }
export const readMatterChannelStatus = (
	channel: DeviceStatusChannel,
	statusSnapshot: unknown
): DeviceChannelStatusRead => {
	const entry = MATTER_CHANNELS[channel.channelKey];

	if (!entry || !channel.vendorComponent || !channel.vendorProperty || !isRecord(statusSnapshot)) {
		return {found: false};
	}

	const read = readPropertyPath(statusSnapshot[channel.vendorComponent], channel.vendorProperty);
	const cluster = (statusSnapshot[channel.vendorComponent] as Record<string, any> | undefined)?.[entry.behavior] ?? {};

	return read.found
		? {found: true, value: entry.fromMatter(read.value, cluster)}
		: {found: false};
};
