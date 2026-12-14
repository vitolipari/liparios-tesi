/* Messaggi delle code dei dispositivi → stato in cache ===================================================================

Unico punto in cui un messaggio di una coda (MQTT di Shelly, servizio messaggi Tuya, lettura periodica Modbus di
Solis) aggiorna lo stato dei dispositivi,
come `logDeviceMessageRow` lo è per il log. Ogni coda traduce il proprio messaggio in un `DeviceQueueMessage`; qui si
cercano i dispositivi logici dell'hardware, si unisce il messaggio allo snapshot del vendor, si ricalcolano i canali e
si aggiorna la cache, che avvisa anche il Bridge Matter. Del database si scrive solo lo storico dei canali
(`device.storical.ts`), che all'avvio ripopola la cache; la PWA vede i valori alla prossima lettura.

Dopo la cache il messaggio passa al motore degli scenari (`runScenariosOnDeviceUpdate`), con il dispositivo di prima
per riconoscere i canali aggiornati. La sorgente del messaggio Shelly (`switch`, `HTTP_in`, `SHC` o nessuna) non conta
per lo stato e il motore degli scenari per ora non la usa.
*/

import {isRecord, log} from '../../utils/utils';
import {DeviceType} from './device.model';
import {DeviceListRow} from './device.entity';
import {getDeviceByPhysicalId} from './device.repository';
import {deviceRowChannels} from './device.mapper';
import {getDeviceFromCache, listCachedDevices, refreshDeviceInCache} from './device.cache';
import {applyDeviceStatusSnapshot, componentName} from './device.utils';
import {readShellyChannelStatus, shellyIndexedComponentKey} from './shelly/shelly.sdk';
import {isSleepingShelly} from './shelly/shelly.device.models';
import {TuyaFamilyType, TuyaStatusSnapshot, TuyaThingModel} from './tuya/tuya.device.model';
import {applyTuyaReportTimes, getTuyaThingModel, readTuyaChannelStatus} from './tuya/tuya.sdk';
import {saveStoricalDeviceData} from './device.storical';
import {SolisStatusSnapshot} from './solis/solis.device.model';
import {applySolisStatus} from './solis/solis.sdk';
import {runScenariosOnDeviceUpdate} from '../scenario/scenario.engine';

export type DeviceQueueMessage =
	// Shelly, rotta `status/<componente>` (es. `switch:0`, `input:0`): stato del componente
	| {kind: 'component-status'; physicalId: string; component: string; status: Record<string, unknown>; receivedAt: number}
	// Tuya, report di stato (protocol 4): data point con il valore grezzo e l'istante del report `t`
	| {kind: 'data-points'; physicalId: string; dataPoints: Record<string, unknown>[]; receivedAt: number}
	// Solis, lettura periodica Modbus (`solis.queue.ts`): snapshot completo dei valori correnti
	| {kind: 'registers'; physicalId: string; snapshot: SolisStatusSnapshot; receivedAt: number}
	// Shelly, rotta `online`: il broker pubblica `false` quando il dispositivo si scollega;
	// Solis, lettura periodica non riuscita: OFFLINE
	| {kind: 'availability'; physicalId: string; availability: 'ONLINE' | 'OFFLINE'; receivedAt: number};

type CachedEntry = {row: DeviceListRow; device: DeviceType};
// dispositivo aggiornato dal messaggio con quello di prima, che serve agli scenari per sapere quali canali sono cambiati
type UpdatedEntry = CachedEntry & {previous: DeviceType};

// integrazione a cui appartiene ogni tipo di messaggio: una riga di un'altra integrazione non viene toccata
const MESSAGE_INTEGRATION: Record<DeviceQueueMessage['kind'], string[]> = {
	'component-status': ['shelly'],
	'data-points': ['tuya'],
	'registers': ['solis'],
	'availability': ['shelly', 'solis']
};

// Shelly: il componente aggiorna il dispositivo solo se un suo canale lo legge (es. `switch:0`); lo snapshot
// della lettura completa ha una chiave per funzione (`Switch`), quindi il messaggio si unisce lì. Un componente
// con indice maggiore di 0 (`input:2` dello Shelly i4) ha invece la propria chiave, come la legge `readShellyChannelStatus`
const applyShellyComponentStatus = (
	message: Extract<DeviceQueueMessage, {kind: 'component-status'}>,
	{row, device}: CachedEntry
): DeviceType | null => {
	const component = message.component.trim().toLowerCase();
	const channels = deviceRowChannels(row);

	if (!channels.some(channel => channel.vendorComponent?.trim().toLowerCase() === component)) {
		return null;
	}

	const previousSnapshot = isRecord(device.hardware.status) ? device.hardware.status : {};
	const feature = componentName(component);
	let indexedKey: string | null = shellyIndexedComponentKey(component);
	const snapshotKey = indexedKey ?? Object.keys(previousSnapshot).find(key => key.toLowerCase() === feature) ?? feature;
	const previousComponent = isRecord(previousSnapshot[snapshotKey]) ? previousSnapshot[snapshotKey] : {};
	const componentSnapshot = {...previousComponent, ...message.status};

	// canali ricalcolati sulle sole proprietà del messaggio: gli altri conservano valore e lastTime, anche dello stesso
	// componente. Lo Shelly H&T Gen1 manda temperature, humidity e battery in tre messaggi, spesso nello stesso
	// millisecondo: ricalcolando tutto il componente il primo messaggio dava a ogni misura il suo istante, i
	// successivi non cambiavano più il lastTime, e gli scenari e lo storico vedevano l'umidità della sveglia prima
	const updatedDevice = applyDeviceStatusSnapshot(
		device,
		channels,
		{[snapshotKey]: message.status},
		message.receivedAt,
		readShellyChannelStatus
	);

	return {
		...updatedDevice,
		hardware: {
			...updatedDevice.hardware,
			status: {...previousSnapshot, [snapshotKey]: componentSnapshot}
		}
	} as DeviceType;
};

// Tuya: i data point si uniscono allo snapshot con scala e tipo del thing model; il lastTime è l'istante del report
const applyTuyaDataPoints = (
	message: Extract<DeviceQueueMessage, {kind: 'data-points'}>,
	{row, device}: CachedEntry,
	config: TuyaThingModel
): DeviceType => {
	const hardware = device.hardware as TuyaFamilyType;
	const snapshot: TuyaStatusSnapshot = {...(hardware.status ?? {})};

	message.dataPoints.forEach(item => {
		const code = typeof item.code === 'string' ? item.code : '';
		if (!code) return;

		snapshot[code] = {
			dpId: config[code]?.dpId ?? 0,
			type: config[code]?.type ?? 'string',
			value: item.value,
			scale: config[code]?.scale ?? 0,
			time: typeof item.t === 'number' ? item.t : message.receivedAt
		};
	});

	const channels = deviceRowChannels(row);
	const updatedDevice = applyTuyaReportTimes(
		applyDeviceStatusSnapshot(device, channels, snapshot, message.receivedAt, readTuyaChannelStatus),
		channels,
		snapshot,
		message.receivedAt
	);

	return {
		...updatedDevice,
		hardware: {
			...hardware,
			config,
			status: snapshot
		} as TuyaFamilyType
	};
};

// thing model Tuya: quello in cache, oppure dal cloud una volta (dopo un riavvio del Core la cache non lo ha)
const tuyaThingModelFor = (
	message: DeviceQueueMessage,
	entries: CachedEntry[]
): TuyaThingModel | Promise<TuyaThingModel> => {
	if (message.kind !== 'data-points' || entries.length === 0) {
		return {};
	}

	const config = (entries[0].device.hardware as TuyaFamilyType | undefined)?.config ?? {};

	return Object.keys(config).length > 0 ? config : getTuyaThingModel(message.physicalId);
};

// dispositivo aggiornato dal messaggio, null se il messaggio non cambia nulla e la cache resta com'è
const applyMessageToDevice = (
	message: DeviceQueueMessage,
	entry: CachedEntry,
	config: TuyaThingModel
): DeviceType | null => {
	switch (message.kind) {
		case 'component-status': {
			let updatedDevice: DeviceType | null = applyShellyComponentStatus(message, entry);
			// dispositivo che dorme: una misura ricevuta vuol dire che è sveglio e raggiungibile
			if( !!updatedDevice && isSleepingShelly(entry.row.generation, entry.row.model) ) {
				return {...updatedDevice, availability: 'ONLINE'};
			}
			return updatedDevice;
		}
		case 'data-points':
			return applyTuyaDataPoints(message, entry, config);
		case 'registers':
			return applySolisStatus(entry.device, deviceRowChannels(entry.row), message.snapshot, message.receivedAt);
		case 'availability':
			// dispositivo che dorme: online false arriva a ogni addormentamento e non vuol dire irraggiungibile
			if( isSleepingShelly(entry.row.generation, entry.row.model) && message.availability === 'OFFLINE' ) {
				return null;
			}
			return entry.device.availability === message.availability
				? null
				: {...entry.device, availability: message.availability};
	}
};

// righe del database (integrazione e canali) per identificativo fisico, con gli id dei dispositivi in cache a cui
// si riferiscono: i canali si scrivono solo alla registrazione, quindi le righe restano valide finché l'insieme
// dei dispositivi in cache di quell'hardware non cambia (registrazione o rimozione)
const rowsByPhysicalId = new Map<string, {deviceIds: string; rows: DeviceListRow[]}>();

// righe dei dispositivi dell'hardware: dalla memoria se l'insieme in cache è lo stesso, altrimenti dal database
const deviceRowsFor = (physicalId: string, deviceIds: string): Promise<DeviceListRow[]> => {
	const remembered = rowsByPhysicalId.get(physicalId);

	if (remembered && remembered.deviceIds === deviceIds) {
		return Promise.resolve(remembered.rows);
	}

	return (
		getDeviceByPhysicalId(physicalId)
			.then((rows: DeviceListRow[]) => {
				rowsByPhysicalId.set(physicalId, {deviceIds, rows});
				return rows;
			})
			.catch((e: any) => {
				log(`errore in deviceRowsFor: lettura delle righe di ${physicalId}`);
				log(e);
				return Promise.reject(e);
			})
	);
};

// Applica il messaggio a tutti i dispositivi logici in cache dell'hardware (più di uno con più componenti)
// e restituisce quelli aggiornati; i dispositivi non in cache non si toccano, la cache è popolata all'avvio.
// Il database si legge solo al primo messaggio dell'hardware o dopo una registrazione o rimozione.
export const applyDeviceQueueMessage = (message: DeviceQueueMessage): Promise<DeviceType[]> => {
	// dispositivi in cache dell'hardware: `hardware.id` è l'id MQTT per Shelly, il Device ID per Tuya e il numero
	// di serie per Solis
	const deviceIds = listCachedDevices()
		.filter(device => String((device.hardware as {id?: unknown} | undefined)?.id ?? '') === message.physicalId)
		.map(device => String(device.id))
		.sort()
		.join(',');

	if (!message.physicalId || !deviceIds) {
		return Promise.resolve([]);
	}

	return (
		deviceRowsFor(message.physicalId, deviceIds)
			.then((rows: DeviceListRow[]) => {
				const entries = rows
					.filter(row => MESSAGE_INTEGRATION[message.kind].includes(row.integration.toLowerCase().trim()))
					.map(row => ({row, device: getDeviceFromCache(row.id)}))
					.filter((entry): entry is CachedEntry => entry.device !== null);

				return Promise.all([
					entries,
					tuyaThingModelFor(message, entries)
				] as [CachedEntry[], TuyaThingModel | Promise<TuyaThingModel>]);
			})
			.then(([entries, config]) => {

				// dispositivi riletti dalla cache nello stesso passo che la aggiorna, senza attese in mezzo: i messaggi
				// arrivati insieme (lo Shelly H&T Gen1 a ogni sveglia pubblica temperature, humidity, battery) leggevano
				// tutti la cache di prima, gli scenari vedevano valori vecchi e l'ultimo messaggio cancellava gli altri
				let updatedEntries: UpdatedEntry[] = entries
					.map((entry: CachedEntry) => ({row: entry.row, device: getDeviceFromCache(entry.row.id)}))
					.filter((entry: {row: DeviceListRow; device: DeviceType | null}) => entry.device !== null)
					.map((entry: {row: DeviceListRow; device: DeviceType | null}) => entry as CachedEntry)
					.map((entry: CachedEntry) => ({row: entry.row, previous: entry.device, device: applyMessageToDevice(message, entry, config)}))
					.filter((entry: {row: DeviceListRow; previous: DeviceType; device: DeviceType | null}) => entry.device !== null)
					.map((entry: {row: DeviceListRow; previous: DeviceType; device: DeviceType | null}) => entry as UpdatedEntry)
				;
				
				
				// if(updatedDevice.name.indexOf('Energia') === -1) {
				// 	log('device update status', updatedDevice.id, updatedDevice.name, updatedDevice.channel, updatedDevice.status);
				// }
				
				updatedEntries
					.forEach((entry: UpdatedEntry) => {
						if( entry.device.name.trim().toLowerCase().indexOf('energia') === -1 ) {
							log('⌐-- device update status', entry.device.id, entry.device.name); // , entry.device.channel, entry.device.status);
							entry.device.channel.forEach((ch: string, i: number) => log(`| ${ ch }: ${ entry.device.status[i] }`))
							log('⌙--------------------');
						}
					})
				;
				

				updatedEntries
					.forEach((entry: UpdatedEntry) => refreshDeviceInCache(entry.device))
				;

				// scenari dopo la cache, da cui si leggono gli eventi sugli altri canali
				updatedEntries
					.forEach((entry: UpdatedEntry) => runScenariosOnDeviceUpdate(entry.previous, entry.device))
				;

				// lo storico si scrive dopo la cache: un suo errore è già registrato e non cambia il risultato
				return Promise.all([
					updatedEntries.map((entry: CachedEntry) => entry.device),
					saveStoricalDeviceData(
						updatedEntries
							.map((entry: CachedEntry) => ({device: entry.device, channels: deviceRowChannels(entry.row)}))
					)
				] as [DeviceType[], Promise<void>]);
			})
			.then(([devices]) => devices)
			.catch((e: any) => {
				log(`errore in applyDeviceQueueMessage: messaggio ${message.kind} di ${message.physicalId}`);
				log(e);
				return Promise.reject(e);
			})
	);
};
