import {DeviceCatalogItem, DeviceType} from '../device.model';
import {deviceTypeToEntities} from '../device.mapper';
import {persistDeviceEntities} from '../device.repository';
import {getDeviceFromCache, refreshDeviceInCache} from '../device.cache';
import {applyDeviceStatusSnapshot, DeviceStatusChannel} from '../device.utils';
import {matterAdapter} from './matter.adapter';
import {readMatterChannelStatus} from './matter.channels';
import {saveStoricalDeviceData} from '../device.storical';
import {runScenariosOnDeviceUpdate} from '../../scenario/scenario.engine';
import {canonicalMac, getLastElementOr, log} from "../../../utils/utils";

// tipi di interfaccia di General Diagnostics che hanno MAC e IPv4: Wi-Fi (1) ed Ethernet (2); l'interfaccia di loopback
// `lo` (127.0.0.1) ha tipo Unspecified (0) e resta esclusa
const MATTER_IP_INTERFACE_TYPES: number[] = [1, 2];

// applica al dispositivo lo stato del nodo: canali, raggiungibilità, MAC e IPv4 e copia dello stato in hardware.status
const applyMatterStatus = (
	device: DeviceType,
	channels: DeviceStatusChannel[],
	nodeStatus: {status: Record<string, any>; online: boolean}
): DeviceType => {
	const updatedDevice = applyDeviceStatusSnapshot(
		device,
		channels,
		nodeStatus.status,
		Date.now(),
		readMatterChannelStatus
	);

	// MAC e IPv4 dell'interfaccia di rete attiva, dal cluster General Diagnostics dell'endpoint 0 (i byte arrivano come
	// oggetto {"0": 192, …}). L'indirizzo del commissioning è l'IPv6 link-local visto dal controller, con interfaccia e
	// porta: non è l'IP del dispositivo. Senza questi dati restano MAC e IP che il dispositivo aveva
	let networkInterface: Record<string, any> | null = (nodeStatus.status['0']?.generalDiagnostics?.networkInterfaces ?? [])
		.filter((item: any) => !!item?.isOperational)
		.filter((item: any) => MATTER_IP_INTERFACE_TYPES.includes(item.type))
		.reduce(getLastElementOr, null)
	;

	let mac: string | null = canonicalMac(
		Object.values(networkInterface?.hardwareAddress ?? {})
			.map((byte: any) => parseInt(''+ byte).toString(16).padStart(2, '0'))
			.join('')
	);

	let ipBytes: any[] = Object.values((networkInterface?.iPv4Addresses ?? [])[0] ?? {});
	let ip: string = ipBytes.length === 4 ? ipBytes.join('.') : '';

	return {
		...updatedDevice,
		mac: mac ?? updatedDevice.mac,
		ip: ip || updatedDevice.ip,
		availability: nodeStatus.online ? 'ONLINE' : 'OFFLINE',
		hardware: {...updatedDevice.hardware, status: nodeStatus.status}
	};
};

// A ogni cambio del nodo (subscription del controller) rilegge lo stato e aggiorna il dispositivo in cache;
// da lì l'aggiornamento arriva anche al Bridge
const watchMatterDevice = (
	deviceId: number | string,
	nodeId: string,
	channels: DeviceStatusChannel[]
): Promise<void> => (
	matterAdapter.watch(nodeId, () => {
		matterAdapter.nodeStatus(nodeId)
			.then(nodeStatus => {
				let cachedDevice: DeviceType | null = getDeviceFromCache(deviceId);
				if( !cachedDevice ) {
					return undefined;
				}
				
				let updatedDevice: DeviceType = applyMatterStatus(cachedDevice, channels, nodeStatus);
				refreshDeviceInCache(updatedDevice);

				// scenari dopo la cache, come per le code
				runScenariosOnDeviceUpdate(cachedDevice, updatedDevice);

				// storico dei canali come per le code: misure ogni 10 secondi, stati al cambio
				return saveStoricalDeviceData([{device: updatedDevice, channels}]);
			})
			.catch((e: any) => {
				log(`errore in watchMatterDevice: aggiornamento del dispositivo ${deviceId} dal nodo ${nodeId}`);
				log(e);
			});
	})
		.then(() => undefined)
		.catch((e: any) => {
			log(`errore in watchMatterDevice: osservazione del nodo ${nodeId} per il dispositivo ${deviceId}`);
			log(e);
			return Promise.reject(e);
		})
);

// Stato di un nodo nativo già registrato (avvio della cache e GET /device/status/:id): ultimo stato
// ricevuto dal controller; da qui in poi il dispositivo segue i cambi del nodo. In errore il
// dispositivo resta com'è, con availability ERROR
export const readMatterDevice = (
	device: DeviceType,
	channels: DeviceStatusChannel[]
): Promise<DeviceType> => {
	const nodeId = String((device.hardware as {id?: unknown})?.id ?? '');
	return (
		matterAdapter.nodeStatus(nodeId)
			.then(nodeStatus => Promise.all([
				applyMatterStatus(device, channels, nodeStatus),
				watchMatterDevice(device.id, nodeId, channels)
			]))
			.then(([updatedDevice]) => updatedDevice)
			.catch((e: any) => {
				log(`errore in readMatterDevice: stato del dispositivo ${device.id}, nodo ${nodeId}`);
				log(e);
				return {...device, availability: 'ERROR'};
			})
	);
};

// Registra un nodo già commissionato nella fabric LipariOS (hardware.id = node ID del job di commissioning):
// dati del prodotto e canali dallo stato del nodo, salvataggio con l'associazione NATIVE nella stessa
// transazione, poi cache e osservazione dei cambi
export const addNewMatterDevice = (data: DeviceType, catalogItem: DeviceCatalogItem): Promise<DeviceType> => {
	const nodeId = String((data.hardware as {id?: unknown})?.id ?? '').trim();

	if (!nodeId || nodeId === '0') {
		return Promise.reject(new Error('Serve il node ID Matter (hardware.id) del nodo commissionato: valore non valido'));
	}

	return (
		matterAdapter.nodeStatus(nodeId)
			.then(nodeStatus => {
				const info = nodeStatus.status['0']?.basicInformation ?? {};
				const dataPack: DeviceType = {
					...data,
					family: 'matter',
					model: String(info.productLabel || info.productName || data.model || ''),
					productName: String(info.productName || data.productName || ''),
					firmware: String(info.softwareVersionString || ''),
					hardware: {
						id: nodeId,
						name: String(info.productName || data.name || ''),
						gen: '',
						config: {},
						status: nodeStatus.status
					}
				};
				const endpointIds = Object.keys(nodeStatus.status).map(Number).filter((endpoint: number) => endpoint !== 0);
				const entities = {
					...deviceTypeToEntities(dataPack, catalogItem),
					matter: {
						fabricId: matterAdapter.fabricId(),
						nodeId,
						endpointIdsJson: JSON.stringify(endpointIds)
					}
				};
				return Promise.all([dataPack, entities, nodeStatus, endpointIds, persistDeviceEntities(entities)]);
			})

			// Salvataggio nella cache soltanto dopo il commit
			.then(([dataPack, entities, nodeStatus, endpointIds, deviceId]) => {
				const device: DeviceType = {
					...applyMatterStatus({...dataPack, id: deviceId}, entities.channels, nodeStatus),
					matter: {
						id: deviceId,
						mode: 'NATIVE',
						nodeID: nodeId,
						fabricID: entities.matter.fabricId ?? '',
						endpiontIDs: endpointIds,
						bridgeEndpiontIDs: []
					}
				};
				refreshDeviceInCache(device);
				return Promise.all([device, watchMatterDevice(deviceId, nodeId, entities.channels)]);
			})
			.then(([device]) => device)
			.catch((e: any) => {
				log(`errore in addNewMatterDevice: registrazione del nodo ${nodeId}`);
				log(e);
				return Promise.reject(e);
			})
	);
};
