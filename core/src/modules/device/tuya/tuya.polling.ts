/* Tuya — lettura periodica e stato dopo i comandi =======================================================================
Il piano di prova di IoT Core ha una quota mensile di messaggi e chiamate API, e il climatizzatore, che riporta a ogni
variazione, da solo esaurisce i messaggi del mese (30/10). I dispositivi così vengono esclusi dal servizio messaggi sul
portale (tolti dai test device, `Device Id Not In` nella regola di produzione: le regole non filtrano per data point),
e il Core ne legge lo shadow ogni LIPARIOS_TUYA_POLL_SECONDS (300 secondi se manca): una chiamata per dispositivo,
con il thing model già in cache. Al punto unico delle code (`applyDeviceQueueMessage`) passano solo i data point
riportati dopo l'ultimo noto, o con un valore diverso, cioè quello che avrebbe portato un messaggio.

I dispositivi da leggere sono in LIPARIOS_TUYA_POLL_DEVICES, Device ID Tuya separati da virgola: senza la variabile la
lettura non parte. Core di sviluppo e di produzione usano lo stesso progetto cloud e la stessa quota: con la lettura
attiva su tutti e due (decisione di Vito, 30/10) un dispositivo ogni 300 secondi costa circa 17.300 chiamate al mese.

Dopo un comando del Core (PWA, timer, scenari) accettato dal cloud la cache prende subito il valore inviato, senza
aspettare il messaggio o la lettura successiva; se il dispositivo non l'ha applicato, la lettura successiva lo corregge.
*/

import {DeviceType} from '../device.model';
import {listCachedDevices} from '../device.cache';
import {applyDeviceQueueMessage} from '../device.message';
import {executePromiseSequence} from '../../../utils/promise-utils';
import {getLastElementOr, log} from '../../../utils/utils';
import {isTuyaConfigured, isTuyaEnabled} from './tuya.cloud';
import {getTuyaThingProperties, setTuyaProperties} from './tuya.sdk';
import {TuyaFamilyType, TuyaStatusSnapshot} from './tuya.device.model';

const TUYA_POLL_DEFAULT_SECONDS: number = 300;

let tuyaPollingStarted: boolean = false;

const tuyaPollIntervalMs = (): number => (parseInt(''+ process.env.LIPARIOS_TUYA_POLL_SECONDS) || TUYA_POLL_DEFAULT_SECONDS) * 1000;

// Device ID Tuya della variabile LIPARIOS_TUYA_POLL_DEVICES (separati da virgola), senza vuoti e doppioni
export const tuyaPolledDeviceIDs = (devicesID: string | undefined): string[] => (
	Array.from(
		new Set(
			(''+ (devicesID ?? ''))
				.split(',')
				.map((id: string) => id.trim())
				.filter((id: string) => !!id)
		)
	)
);

// Data point della lettura da passare alla cache, nel formato dei report della coda ({code, value, t}): quelli che la
// cache non conosce, quelli riportati dopo l'ultimo noto e quelli con un valore diverso (comando non applicato)
export const newTuyaDataPoints = (known: TuyaStatusSnapshot, read: TuyaStatusSnapshot): Record<string, unknown>[] => {

	let dataPoints: Record<string, unknown>[] = [];

	Object.keys(read)
		.forEach((code: string) => {
			let knownDataPoint = known[code];
			let readDataPoint = read[code];

			if( !knownDataPoint ) {
				dataPoints.push({code, value: readDataPoint.value, t: readDataPoint.time});
				return;
			}
			if( readDataPoint.time > knownDataPoint.time ) {
				dataPoints.push({code, value: readDataPoint.value, t: readDataPoint.time});
				return;
			}
			if( readDataPoint.value !== knownDataPoint.value ) {
				dataPoints.push({code, value: readDataPoint.value, t: readDataPoint.time});
			}
		})
	;

	return dataPoints;
};

// dispositivo Tuya in cache con questo Device ID, null se non è registrato
const cachedTuyaDevice = (physicalID: string): DeviceType | null => (
	listCachedDevices()
		.filter((device: DeviceType) => (''+ device.family).trim().toLowerCase() === 'tuya')
		.filter((device: DeviceType) => (''+ ((device.hardware as {id?: unknown})?.id ?? '')).trim() === physicalID)
		.reduce(getLastElementOr, null)
);

// Legge lo shadow del dispositivo e passa alla cache i data point nuovi. Non rifiuta mai: un errore (cloud
// irraggiungibile, quota esaurita) lascia la cache com'è fino al giro successivo
const pollTuyaDevice = (physicalID: string): Promise<void> => {

	let device: DeviceType | null = cachedTuyaDevice(physicalID);

	if( !device ) {
		return Promise.resolve();
	}

	let hardware: TuyaFamilyType = device.hardware as TuyaFamilyType;

	return (
		getTuyaThingProperties(physicalID, hardware.config ?? {})
			.then((snapshot: TuyaStatusSnapshot) => newTuyaDataPoints(hardware.status ?? {}, snapshot))
			.then((dataPoints: Record<string, unknown>[]) => (
				dataPoints.length === 0
					? []
					: applyDeviceQueueMessage({kind: 'data-points', physicalId: physicalID, dataPoints, receivedAt: Date.now()})
			))
			.then(() => undefined)
			.catch((e: any) => {
				log(`errore in pollTuyaDevice: lettura dello shadow del dispositivo Tuya ${ physicalID }`);
				log(e);
				return undefined;
			})
	);
};

// legge i dispositivi uno dopo l'altro, poi programma il giro successivo; un errore non ferma la lettura periodica
const pollTuyaDevices = (): void => {

	executePromiseSequence(
		tuyaPolledDeviceIDs(process.env.LIPARIOS_TUYA_POLL_DEVICES)
			.map((physicalID: string) => () => pollTuyaDevice(physicalID))
	)
		.then(() => {
			setTimeout(pollTuyaDevices, tuyaPollIntervalMs());
		})
		.catch((e: any) => {
			log('errore in pollTuyaDevices: giro di lettura dei dispositivi Tuya interrotto');
			log(e);
			setTimeout(pollTuyaDevices, tuyaPollIntervalMs());
		})
	;
};

// Avvia la lettura periodica una sola volta, con il primo giro dopo un intervallo (cache dei dispositivi pronta);
// solo con Tuya attivo e configurato e almeno un dispositivo in LIPARIOS_TUYA_POLL_DEVICES. Non rifiuta mai
export const startTuyaPolling = (): Promise<void> => {

	let deviceIDs: string[] = tuyaPolledDeviceIDs(process.env.LIPARIOS_TUYA_POLL_DEVICES);

	if( !isTuyaEnabled() || !isTuyaConfigured() || deviceIDs.length === 0 ) {
		log('lettura periodica Tuya non avviata: LIPARIOS_TUYA_POLL_DEVICES vuota, oppure Tuya non attivo o non configurato');
		return Promise.resolve();
	}

	if( !tuyaPollingStarted ) {
		tuyaPollingStarted = true;
		log(`lettura periodica Tuya di ${ deviceIDs.length } dispositivi ogni ${ tuyaPollIntervalMs() / 1000 } secondi`);
		setTimeout(pollTuyaDevices, tuyaPollIntervalMs());
	}

	return Promise.resolve();
};

// valori inviati con il comando → cache, con l'istante del comando come istante del report; non rifiuta mai
const applyTuyaCommandToCache = (physicalID: string, properties: Record<string, unknown>): Promise<DeviceType[]> => {

	let now: number = Date.now();

	return (
		applyDeviceQueueMessage({
			kind: 'data-points',
			physicalId: physicalID,
			dataPoints: Object.keys(properties)
				.map((code: string) => ({code, value: properties[code], t: now})),
			receivedAt: now
		})
			.then((devices: DeviceType[]) => devices)
			.catch((e: any) => {
				log(`errore in applyTuyaCommandToCache: valori del comando non applicati alla cache del dispositivo Tuya ${ physicalID }`);
				log(e);
				return [];
			})
	);
};

// Comando del Core al dispositivo (es. {Power: true}); accettato dal cloud, la cache prende subito i valori inviati.
// Un errore della cache non annulla il comando, già eseguito
export const sendTuyaCommand = (physicalID: string, properties: Record<string, unknown>): Promise<unknown> => (
	setTuyaProperties(physicalID, properties)
		.then((result: unknown) => Promise.all([result, applyTuyaCommandToCache(physicalID, properties)]))
		.then(([result]: [unknown, DeviceType[]]) => result)
		.catch((e: any) => {
			log(`errore in sendTuyaCommand: comando al dispositivo Tuya ${ physicalID }`);
			log(e);
			return Promise.reject(e);
		})
);
