/* Solis — lettura periodica ===========================================================================================
L'inverter non ha una coda MQTT né un servizio messaggi: il Core lo interroga via Modbus ogni
LIPARIOS_SOLIS_POLL_SECONDS (10 secondi se manca, come l'intervallo dello storico delle misure) e passa ogni
lettura al punto unico delle code (`applyDeviceQueueMessage`), come fanno Shelly e Tuya. Solo letture: il Core
non scrive nulla verso l'inverter.

La lettura successiva parte solo dopo la fine della precedente, quindi due letture distano sempre almeno un
intervallo e lo storico non ne scarta nessuna. Gli inverter registrati si prendono dalla cache a ogni giro: un
dispositivo appena registrato entra al giro successivo senza riavviare nulla.

Se la lettura fallisce, il router può aver dato l'indirizzo del dongle a un altro dispositivo: il Core cerca
l'inverter per MAC con la stessa riconciliazione degli Shelly (refreshMacIp), al più una volta ogni
SOLIS_RELOCATION_INTERVAL_MS per inverter, e il giro successivo legge il nuovo indirizzo dalla cache.
*/

import {DeviceType} from '../device.model';
import {listCachedDevices} from '../device.cache';
import {applyDeviceQueueMessage} from '../device.message';
import {readSolisStatus} from './solis.sdk';
import {SolisStatusSnapshot} from './solis.device.model';
import {executePromiseSequence} from '../../../utils/promise-utils';
import {refreshMacIp} from '../device.service';
import {log} from "../../../utils/utils";

const SOLIS_RELOCATION_INTERVAL_MS: number = 5 * 60 * 1000;

let solisQueueStarted: boolean = false;

// ultimo tentativo di ricerca dell'indirizzo, per numero di serie dell'inverter
let lastRelocationByInverter: Map<string, number> = new Map<string, number>();

const solisPollIntervalMs = (): number => (parseInt(''+ process.env.LIPARIOS_SOLIS_POLL_SECONDS) || 10) * 1000;

// inverter in cache, uno per numero di serie (più dispositivi logici possono condividere lo stesso hardware)
const cachedSolisInverters = (): {physicalID: string; ip: string}[] => {
	
	let inverters: Map<string, string> = new Map<string, string>();
	
	listCachedDevices()
		.filter((device: DeviceType) => (''+ device.family).trim().toLowerCase() === 'solis')
		.forEach((device: DeviceType) => {
			let physicalID: string = (''+ ((device.hardware as {id?: unknown})?.id ?? '')).trim();
			if( !!physicalID && !!device.ip && !inverters.has(physicalID) ) {
				inverters.set(physicalID, device.ip);
			}
		})
	;
	
	return Array
		.from(inverters.entries())
		.map(([physicalID, ip]: [string, string]) => ({physicalID, ip}))
	;
};

// Dopo una lettura non riuscita cerca l'inverter per MAC (scansione della rete), al più una volta ogni
// SOLIS_RELOCATION_INTERVAL_MS: la lettura periodica fallisce a ogni giro finché l'indirizzo non torna. Non rifiuta mai
const relocateSolisInverter = (physicalID: string): Promise<void> => {
	
	let now: number = Date.now();
	let lastAttempt: number = lastRelocationByInverter.get(physicalID) ?? 0;
	
	if( now - lastAttempt < SOLIS_RELOCATION_INTERVAL_MS ) {
		return Promise.resolve();
	}
	
	lastRelocationByInverter.set(physicalID, now);
	
	let devices: DeviceType[] = listCachedDevices()
		.filter((device: DeviceType) => (''+ device.family).trim().toLowerCase() === 'solis')
		.filter((device: DeviceType) => (''+ ((device.hardware as {id?: unknown})?.id ?? '')).trim() === physicalID)
	;
	
	return refreshMacIp(devices)
		.then(() => undefined)
		.catch((e: any) => {
			log(`errore in relocateSolisInverter: ricerca del nuovo indirizzo dell'inverter ${ physicalID }`);
			log(e);
			return undefined;
		})
	;
};

// una lettura riuscita aggiorna i canali; una non riuscita rende il dispositivo OFFLINE e fa cercare il nuovo indirizzo
const pollSolisInverter = (inverter: {physicalID: string; ip: string}): Promise<void> => (
	readSolisStatus(inverter.ip)
		.then((snapshot: SolisStatusSnapshot) => applyDeviceQueueMessage({
			kind: 'registers',
			physicalId: inverter.physicalID,
			snapshot,
			receivedAt: Date.now()
		}))
		.then(() => [true])
		.catch((e: any) => {
			log(`errore in pollSolisInverter: inverter ${ inverter.physicalID } non letto, segnato OFFLINE`);
			log(e);
			return Promise.all([
				false,
				applyDeviceQueueMessage({
					kind: 'availability',
					physicalId: inverter.physicalID,
					availability: 'OFFLINE',
					receivedAt: Date.now()
				})
			]);
		})
		// lettura non riuscita: l'indirizzo può essere cambiato
		.then(([read]: Array<unknown>) => !!read ? undefined : relocateSolisInverter(inverter.physicalID))
		.catch((e: any) => {
			log(`errore in pollSolisInverter: disponibilità OFFLINE dell'inverter ${ inverter.physicalID } non applicata`);
			log(e);
			return undefined;
		})
);

// legge gli inverter uno dopo l'altro, poi programma il giro successivo; un errore non ferma la lettura periodica
const pollSolisInverters = (): void => {
	
	executePromiseSequence(
		cachedSolisInverters()
			.map((inverter: {physicalID: string; ip: string}) => () => pollSolisInverter(inverter))
	)
		.then(() => {
			setTimeout(pollSolisInverters, solisPollIntervalMs());
		})
		.catch((e: any) => {
			log('errore in pollSolisInverters: giro di lettura degli inverter interrotto');
			log(e);
			setTimeout(pollSolisInverters, solisPollIntervalMs());
		})
	;
};

// Avvia la lettura periodica una sola volta, a cache dei dispositivi pronta; non rifiuta mai
export const startSolisMessageQueue = (): Promise<void> => {
	
	if( !solisQueueStarted ) {
		solisQueueStarted = true;
		log(`Lettura periodica degli inverter Solis ogni ${ solisPollIntervalMs() / 1000 } secondi`);
		setTimeout(pollSolisInverters, solisPollIntervalMs());
	}
	
	return Promise.resolve();
};
