import {DeviceType} from './device.model';

const devicesCache = new Map<string, DeviceType>();

const deviceIdsByMqttId = new Map<
	string,
	Set<string>
>();

const mqttIdByDeviceId = new Map<string, string>();

let cacheReady = false;

// chiamato a ogni scrittura (device) e rimozione (null) di un dispositivo, con il dispositivo che c'era prima in cache
// (previous, null se non c'era)
type DeviceCacheListenerType = (deviceID: string, device: DeviceType | null, previous: DeviceType | null) => void;

// li usano il Bridge Matter e la WebSocket verso la PWA (src/index.ts), uno indipendente dall'altro.
// Nessun import da chi li usa, così la cache resta senza dipendenze e senza cicli
const cacheListeners: DeviceCacheListenerType[] = [];

export const addDeviceCacheListener = (listener: DeviceCacheListenerType): void => {
	cacheListeners.push(listener);
};

export type DeviceCacheEntry = {
	device: DeviceType;
	mqttDeviceId: string | null;
};

const normalizeIdentifier = (
	value: number | string,
	name: string
): string => {
	const identifier = String(value).trim();
	
	if (!identifier) {
		throw new Error(`${name} non può essere vuoto`);
	}
	
	return identifier;
};

const removeDeviceFromMqttIndex = (
	deviceId: string
): void => {
	const previousMqttId = mqttIdByDeviceId.get(deviceId);
	
	if (!previousMqttId) {
		return;
	}
	
	const indexedDeviceIds = deviceIdsByMqttId.get(
		previousMqttId
	);
	
	indexedDeviceIds?.delete(deviceId);
	
	if (indexedDeviceIds?.size === 0) {
		deviceIdsByMqttId.delete(previousMqttId);
	}
	
	mqttIdByDeviceId.delete(deviceId);
};

export const putDeviceInCache = (
	mqttDeviceId: string,
	device: DeviceType
): void => {
	const normalizedDeviceId = normalizeIdentifier(
		device.id,
		'DeviceType.id'
	);
	
	const normalizedMqttDeviceId = normalizeIdentifier(
		mqttDeviceId,
		'mqttDeviceId'
	);
	
	removeDeviceFromMqttIndex(normalizedDeviceId);

	let previous: DeviceType | null = devicesCache.get(normalizedDeviceId) ?? null;
	devicesCache.set(normalizedDeviceId, device);

		const indexedDeviceIds = deviceIdsByMqttId.get(
		normalizedMqttDeviceId
	) ?? new Set<string>();
	
	indexedDeviceIds.add(normalizedDeviceId);
	
	deviceIdsByMqttId.set(
		normalizedMqttDeviceId,
		indexedDeviceIds
	);
	
	mqttIdByDeviceId.set(
		normalizedDeviceId,
		normalizedMqttDeviceId
	);

	cacheListeners
		.forEach((listener: DeviceCacheListenerType) => listener(normalizedDeviceId, device, previous))
	;
};

export const refreshDeviceInCache = (device: DeviceType) => {
	const normalizedDeviceId = normalizeIdentifier(
		device.id,
		'DeviceType.id'
	);
	let previous: DeviceType | null = devicesCache.get(normalizedDeviceId) ?? null;
	devicesCache.set(normalizedDeviceId, device);
	cacheListeners
		.forEach((listener: DeviceCacheListenerType) => listener(normalizedDeviceId, device, previous))
	;
}

export const getDeviceFromCache = (
	deviceId: number | string
): DeviceType | null => (
	devicesCache.get(String(deviceId).trim()) ?? null
);

export const getDevicesByMqttId = (
	mqttDeviceId: string
): DeviceType[] => {
	const indexedDeviceIds = deviceIdsByMqttId.get(
		mqttDeviceId.trim()
	);
	
	if (!indexedDeviceIds) {
		return [];
	}
	
	return Array
		.from(indexedDeviceIds)
		.map(deviceId => devicesCache.get(deviceId))
		.filter(
			(device): device is DeviceType =>
				device !== undefined
		);
};

export const removeDeviceFromCache = (
	deviceId: number | string
): boolean => {
	const normalizedDeviceId = String(deviceId).trim();
	
	removeDeviceFromMqttIndex(normalizedDeviceId);
	let previous: DeviceType | null = devicesCache.get(normalizedDeviceId) ?? null;
	cacheListeners
		.forEach((listener: DeviceCacheListenerType) => listener(normalizedDeviceId, null, previous))
	;

	return devicesCache.delete(normalizedDeviceId);
};

export const listCachedDevices = (): DeviceType[] => (
	Array.from(devicesCache.values())
);

export const replaceDeviceCache = (
	entries: DeviceCacheEntry[]
): void => {
	const normalizedEntries = entries.map(entry => ({
		device: entry.device,
		deviceId: normalizeIdentifier(
			entry.device.id,
			'DeviceType.id'
		),
		mqttDeviceId: entry.mqttDeviceId === null
			? null
			: normalizeIdentifier(
				entry.mqttDeviceId,
				'mqttDeviceId'
			)
	}));

	devicesCache.clear();
	deviceIdsByMqttId.clear();
	mqttIdByDeviceId.clear();

	normalizedEntries.forEach(entry => {
		devicesCache.set(entry.deviceId, entry.device);

		if (entry.mqttDeviceId === null) {
			return;
		}

		const indexedDeviceIds = deviceIdsByMqttId.get(
			entry.mqttDeviceId
		) ?? new Set<string>();

		indexedDeviceIds.add(entry.deviceId);
		deviceIdsByMqttId.set(
			entry.mqttDeviceId,
			indexedDeviceIds
		);
		mqttIdByDeviceId.set(
			entry.deviceId,
			entry.mqttDeviceId
		);
	});

	cacheReady = true;

	// caricamento completo all'avvio del Core: la cache è appena stata svuotata, quindi non c'è un dispositivo di prima
	normalizedEntries
		.forEach((entry: {device: DeviceType; deviceId: string; mqttDeviceId: string | null}) => {
			cacheListeners
				.forEach((listener: DeviceCacheListenerType) => listener(entry.deviceId, entry.device, null))
			;
		})
	;
};

export const isDeviceCacheReady = (): boolean => cacheReady;

export const clearDeviceCache = (): void => {
	devicesCache.clear();
	deviceIdsByMqttId.clear();
	mqttIdByDeviceId.clear();
	cacheReady = false;
};




