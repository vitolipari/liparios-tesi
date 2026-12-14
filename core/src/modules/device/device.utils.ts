import {isRecord} from "../../utils/utils";
import {DeviceType, SensorType} from "./device.model";
import {DeviceChannelEntity} from "./device.entity";

type DeviceStatusValue = DeviceType['status'][number];

// colonne della tabella dei messaggi dei dispositivi nel log (MQTT di Shelly e coda Tuya): intestazione e larghezza fissa
const MQTT_LOG_COLUMNS: {title: string, width: number}[] = [
	{title: 'Dispositivo', width: 24},
	{title: 'Sorgente', width: 8},
	{title: 'Rotta', width: 16},
	{title: 'Ruolo', width: 10},
	{title: 'Funzione', width: 10},
	{title: 'ID MQTT / Tuya', width: 30},
	{title: 'Valore', width: 8}
];

// ogni quante righe si ripete l'intestazione, perché il file di log mescola altri messaggi
const MQTT_LOG_HEADER_EVERY_ROWS = 40;

let mqttLogRowCount = 0;

// porta il valore alla larghezza della colonna: spazi a destra o troncamento con «…»
const formatMqttLogCell = (value: string, width: number): string => {
	if (value.length > width) {
		return value.slice(0, width - 1) + '…';
	}

	return value.padEnd(width);
};

// compone una riga della tabella con il prefisso indicato e le celle allineate alle colonne
const formatMqttLogRow = (prefix: string, cells: string[]): string => {
	return [
		prefix,
		...MQTT_LOG_COLUMNS.map((column, index) => formatMqttLogCell(cells[index] ?? '', column.width))
	]
		.join(' │ ')
		.trimEnd();
};

// scrive una riga della tabella con la fonte del messaggio (`===> MQTT`, `===> Tuya`), preceduta dall'intestazione
// alla prima riga e ogni MQTT_LOG_HEADER_EVERY_ROWS: il contatore è unico, la tabella è la stessa per tutte le fonti
export const logDeviceMessageRow = (source: 'MQTT' | 'Tuya', cells: string[]): void => {
	if (mqttLogRowCount % MQTT_LOG_HEADER_EVERY_ROWS === 0) {
		const header: string = formatMqttLogRow('    Fonte', MQTT_LOG_COLUMNS.map(column => column.title));

		// TODO da scrivere in un file
		// log(header);
		// log('─'.repeat(header.length));
	}

	mqttLogRowCount++;
	// TODO da scrivere in un file
	// log(formatMqttLogRow(`===> ${source}`, cells));
	
	
	
	
};


// dispositivi che dormono (Shelly H&T di prima generazione): restano ONLINE finché l'ultima misura è più
// recente di circa due intervalli di invio (il sensore si collega ogni 10 minuti circa)
export const SLEEPING_DEVICE_MAX_SILENCE_MS: number = 25 * 60 * 1000;

// disponibilità di un dispositivo che dorme, dall'ultima misura ricevuta: OFFLINE se non ce n'è nessuna
export const sleepingDeviceAvailability = (device: DeviceType, now: number): 'ONLINE' | 'OFFLINE' => {
	
	let lastReadAt: number = 0;
	(device.lastTime || [])
		.forEach((time: number | string | null) => {
			let readAt: number = Number(time);
			if( Number.isFinite(readAt) && readAt > lastReadAt ) {
				lastReadAt = readAt;
			}
		})
	;
	
	if( lastReadAt === 0 ) {
		return 'OFFLINE';
	}
	
	return (now - lastReadAt) <= SLEEPING_DEVICE_MAX_SILENCE_MS
		? 'ONLINE'
		: 'OFFLINE'
	;
};

export const componentName = (vendorComponent: string): string => (
	vendorComponent.split(':', 1)[0].trim().toLowerCase()
);

export const componentStatus = (
	statusSnapshot: Record<string, unknown>,
	vendorComponent: string
): unknown => {
	const expectedComponent = componentName(vendorComponent);
	const snapshotKey = Object.keys(statusSnapshot).find(
		key => key.toLowerCase() === expectedComponent
	);
	
	return snapshotKey === undefined
		? undefined
		: statusSnapshot[snapshotKey];
};


export const readPropertyPath = (
	value: unknown,
	propertyPath: string
): DeviceChannelStatusRead => {
	let currentValue = value;
	
	for (const segment of propertyPath.split('.')) {
		if (
			!segment
			|| !isRecord(currentValue)
			|| !Object.prototype.hasOwnProperty.call(currentValue, segment)
		) {
			return {found: false};
		}
		
		currentValue = currentValue[segment];
	}
	
	return {found: true, value: currentValue};
};


export type DeviceStatusChannel = Pick<
	DeviceChannelEntity,
	| 'position'
	| 'channelKey'
	| 'kind'
	| 'valueType'
	| 'unit'
	| 'readable'
	| 'vendorComponent'
	| 'vendorProperty'
>;

export type DeviceChannelStatusRead =
	| {found: true; value: unknown}
	| {found: false};

const orderedChannels = (
	channels: DeviceStatusChannel[]
): DeviceStatusChannel[] => (
	[...channels].sort((left, right) => left.position - right.position)
);

const isCompatibleStatusValue = (
	value: unknown,
	channel: DeviceStatusChannel
): value is DeviceStatusValue => {
	if (value === null) return true;
	
	switch (channel.valueType) {
		case 'BOOLEAN':
			return typeof value === 'boolean';
		case 'NUMBER':
			return typeof value === 'number' && Number.isFinite(value);
		case 'STRING':
			return typeof value === 'string';
	}
};

// sensori e attuatori con misura hanno value, unit e soglie: si decide dalla categoria, come nella PWA,
// perché un DeviceType appena registrato può arrivare senza value
const isSensorDevice = (device: DeviceType): boolean => (
	device.category?.id === 'SENSOR' || device.category?.id === 'SENSOR_ACTUATOR'
);

export const applyDeviceStatusSnapshot = (
	device: DeviceType,
	channels: DeviceStatusChannel[],
	statusSnapshot: unknown,
	readAt: number | string,
	readChannelStatus: (
		channel: DeviceStatusChannel,
		statusSnapshot: unknown
	) => DeviceChannelStatusRead
): DeviceType => {
	
	// log('applyDeviceStatusSnapshot: applicazione dello snapshot di stato ai canali');
	
	const sortedChannels = orderedChannels(channels);
	const previousIndexByChannel = new Map(
		device.channel.map((channelKey, index) => [channelKey, index])
	);
	
	const nextStatus: DeviceType['status'] = [];
	const nextLastTime: DeviceType['lastTime'] = [];
	
	sortedChannels.forEach(channel => {
		const previousIndex = previousIndexByChannel.get(channel.channelKey);
		const previousStatus = previousIndex === undefined
			? null
			: device.status[previousIndex] ?? null;
		const previousLastTime = previousIndex === undefined
			? null
			: device.lastTime[previousIndex] ?? null;
		
		if (!channel.readable) {
			nextStatus.push(previousStatus);
			nextLastTime.push(previousLastTime);
			return;
		}
		
		const channelRead = readChannelStatus(channel, statusSnapshot);
		
		if (
			!channelRead.found
			|| !isCompatibleStatusValue(channelRead.value, channel)
		) {
			nextStatus.push(previousStatus);
			nextLastTime.push(previousLastTime);
			return;
		}
		
		nextStatus.push(channelRead.value);
		nextLastTime.push(readAt);
	});
	
	// `signalStatus` non viene calcolato qui: dipende dal payload della singola
	// integrazione e appartiene quindi al suo resolver, che lo assegna partendo
	// dallo status appena letto.
	const updatedDevice: DeviceType = {
		...device,
		channel: sortedChannels.map(channel => channel.channelKey),
		status: nextStatus,
		lastTime: nextLastTime
	};
	
	// if(updatedDevice.name.indexOf('Energia') === -1) {
	// 	log('device update status', updatedDevice.id, updatedDevice.name, updatedDevice.channel, updatedDevice.status);
	// }
	
	if (!isSensorDevice(device)) {
		return updatedDevice;
	}
	
	
	
	return {
		...updatedDevice,
		unit: sortedChannels.map(channel => channel.unit ?? ''),
		value: [...nextStatus],
		minThreshold: Array.isArray((device as Partial<SensorType>).minThreshold)
			? (device as SensorType).minThreshold
			: sortedChannels.map(() => null),
		maxThreshold: Array.isArray((device as Partial<SensorType>).maxThreshold)
			? (device as SensorType).maxThreshold
			: sortedChannels.map(() => null)
	} as SensorType;
};
