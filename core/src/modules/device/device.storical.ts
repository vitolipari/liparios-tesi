/* Storico dei valori dei canali (`storical_device_data`) ===================================================================

Le code dei dispositivi (`applyDeviceQueueMessage`) e le sottoscrizioni Matter aggiornano la cache; qui si decide quali
valori scrivere nello storico e, all'avvio, si rimette in cache l'ultima riga di ogni canale, così un riavvio del Core
non perde lo stato dei dispositivi che dormono (Shelly H&T di prima generazione).

Regole per tipo di canale (Vito, 23/10):
- misure (`MEASUREMENT`): una riga ogni STORICAL_MEASUREMENT_INTERVAL_MS, anche con lo stesso valore, così una
  ricerca su un intervallo di date trova anche un valore rimasto sempre uguale; i contatori di energia in Wh ogni
  STORICAL_ENERGY_INTERVAL_MS (Vito, 13/11: con una riga ogni 10 secondi Energia e Produzione avevano 2 milioni di
  righe in 21 giorni);
- stati e impostazioni (`STATE`, `SETTING`): una riga solo al cambio; i messaggi periodici con lo stesso stato no.
Un cambio di stato causato da un'azione di un timer o di uno scenario porta lo slot (`events_timers.id`) o lo
scenario: `act` registra la causa prima del comando e la prima riga del canale con il valore atteso la prende.
Origine e azione (Vito, 09/11): ogni cambio di stato porta l'origine come la riporta il dispositivo, senza
traduzione (`source` dello Shelly: HTTP_in, switch, SHC, ...; null per le integrazioni che non la riportano) e
l'azione eseguita: se viene da LipariOS il comando di `act` (POWER:ON), che registra la causa per ogni comando
anche senza timer né scenario; altrimenti (a mano, app del produttore) l'azione ricavata dal nuovo valore nello
stesso formato, solo per i dispositivi che accettano azioni.
Le righe non si cancellano.
*/

import {DeviceType, SensorType} from './device.model';
import {StoricalDeviceDataRow} from './device.entity';
import {DeviceChannelStatusRead, DeviceStatusChannel} from './device.utils';
import {addStoricalDeviceData} from './device.repository';
import {readShellyChannelStatus} from './shelly/shelly.sdk';
import {log} from "../../utils/utils";

// misure: una riga al minuto per canale, i contatori di energia in Wh ogni 5 minuti
export const STORICAL_MEASUREMENT_INTERVAL_MS: number = 60 * 1000;
export const STORICAL_ENERGY_INTERVAL_MS: number = 5 * 60 * 1000;

// attesa massima fra l'azione di un timer o di uno scenario e il cambio di stato ricevuto dalla coda
export const STORICAL_CAUSE_WAIT_MS: number = 15 * 1000;

export type StoricalCauseType = {
	timer: number | null;
	scenario: number | null;
};

// ultima riga scritta per canale (`<dispositivo>:<canale>`): si aggiorna a ogni scrittura e all'avvio
const lastStoricalWrites = new Map<string, {value: string; timestamp: number}>();

// cause in attesa per canale: valore atteso in JSON, scadenza, timer o scenario e comando di LipariOS
const pendingStoricalCauses = new Map<string, {value: string; until: number; cause: StoricalCauseType; action: string}>();

const storicalKey = (deviceID: number | string, channelKey: string): string => (
	''+ deviceID +':'+ channelKey
);

export const clearStoricalWrites = (): void => {
	lastStoricalWrites.clear();
	pendingStoricalCauses.clear();
};

// valore del canale atteso dopo l'azione, in JSON come nello storico; null se l'azione non ne ha uno.
// Lo usano anche gli scenari, per non rilanciare un'azione che non cambierebbe nulla
export const expectedActionValue = (action: string): string | null => {

	let type: string = action.split(':')[0].trim().toUpperCase();
	let value: string = (action.split(':')[1] || '').trim().toUpperCase();
	let number: number = parseInt(value);

	if( type === 'POWER' && value === 'ON' ) {
		return 'true';
	}
	if( type === 'POWER' && value === 'OFF' ) {
		return 'false';
	}
	if( type === 'SET' && Number.isFinite(number) ) {
		return ''+ number;
	}
	// impostazioni a valori fissi (SET:cold sul modo del climatizzatore): il testo come scritto nell'azione
	if( type === 'SET' && value.length > 0 ) {
		return JSON.stringify(String(action.split(':')[1] || '').trim());
	}

	return null;
};

// chiamata da `act` prima del comando: il prossimo cambio del canale al valore atteso avrà questa causa
export const markStoricalCause = (
	deviceID: number | string,
	channelKey: string,
	action: string,
	cause: StoricalCauseType,
	now: number
): void => {

	let value: string | null = expectedActionValue(action);
	if( value === null ) {
		return;
	}

	pendingStoricalCauses.set(storicalKey(deviceID, channelKey), {value, until: now + STORICAL_CAUSE_WAIT_MS, cause, action});
};

// comando non riuscito: la causa non vale più
export const clearStoricalCause = (deviceID: number | string, channelKey: string): void => {
	pendingStoricalCauses.delete(storicalKey(deviceID, channelKey));
};

// causa del cambio di stato del canale, con il comando di LipariOS: quella in attesa se il valore è quello atteso
// e non è scaduta
const takeStoricalCause = (key: string, value: string, timestamp: number): StoricalCauseType & {action: string | null} => {

	let pending = pendingStoricalCauses.get(key);
	if( !pending ) {
		return {timer: null, scenario: null, action: null};
	}
	if( timestamp > pending.until ) {
		pendingStoricalCauses.delete(key);
		return {timer: null, scenario: null, action: null};
	}
	if( pending.value !== value ) {
		return {timer: null, scenario: null, action: null};
	}

	pendingStoricalCauses.delete(key);
	return {...pending.cause, action: pending.action};
};

// righe da scrivere per il dispositivo appena aggiornato, con le regole descritte in testa; la memoria delle
// scritture si aggiorna subito, così due messaggi vicini non scrivono due volte
export const storicalRowsToWrite = (device: DeviceType, channels: DeviceStatusChannel[]): StoricalDeviceDataRow[] => {

	let rows: StoricalDeviceDataRow[] = [];

	channels
		.forEach((channel: DeviceStatusChannel) => {
			let index: number = device.channel.indexOf(channel.channelKey);
			if( index < 0 ) {
				return;
			}

			let channelValue: unknown = device.status[index];
			let timestamp: number = Number(device.lastTime[index]);
			if( channelValue === null || channelValue === undefined ) {
				return;
			}
			if( !Number.isFinite(timestamp) || timestamp <= 0 ) {
				return;
			}

			let value: string = JSON.stringify(channelValue);
			let key: string = storicalKey(device.id, channel.channelKey);
			let lastWrite = lastStoricalWrites.get(key);
			let isMeasurement: boolean = channel.kind === 'MEASUREMENT';
			let interval: number = (channel.unit === 'Wh') ? STORICAL_ENERGY_INTERVAL_MS : STORICAL_MEASUREMENT_INTERVAL_MS;
			let tooSoon: boolean = !!lastWrite && (timestamp - lastWrite.timestamp) < interval;
			let unchanged: boolean = !!lastWrite && value === lastWrite.value;
			
			if( isMeasurement && tooSoon ) {
				return;
			}
			if( !isMeasurement && unchanged ) {
				return;
			}
			
			let cause: StoricalCauseType & {action: string | null} = isMeasurement
				? {timer: null, scenario: null, action: null}
				: takeStoricalCause(key, value, timestamp)
			;

			// origine del cambio di stato riportata dallo Shelly nello stato del componente del canale (source),
			// che il messaggio della coda ha appena unito allo snapshot; le misure e le altre integrazioni non l'hanno
			let origin: string | null = null;
			if( !isMeasurement && String(device.family || '').toLowerCase().trim() === 'shelly' ) {
				let source: DeviceChannelStatusRead = readShellyChannelStatus({...channel, vendorProperty: 'source'}, device.hardware?.status);
				if( source.found && typeof source.value === 'string' && source.value.trim().length > 0 ) {
					origin = source.value.trim();
				}
			}

			// azione senza un comando di LipariOS (a mano, app del produttore, timer interno dello Shelly): si ricava
			// dal nuovo valore nel formato di `act`, solo per i dispositivi che accettano azioni (stessa regola di `act`)
			let action: string | null = cause.action;
			let category: string = ''+ (device.category?.id || '');
			let acceptsActions: boolean = category === 'ACTUATOR' || category === 'SENSOR_ACTUATOR';
			if( !isMeasurement && action === null && acceptsActions ) {
				if( typeof channelValue === 'boolean' ) {
					action = channelValue ? 'POWER:ON' : 'POWER:OFF';
				}
				if( typeof channelValue === 'number' && Number.isInteger(channelValue) ) {
					action = 'SET:'+ channelValue;
				}
				if( typeof channelValue === 'string' ) {
					action = 'SET:'+ channelValue;
				}
			}

			lastStoricalWrites.set(key, {value, timestamp});
			rows.push({
				device: parseInt(''+ device.id),
				channelKey: channel.channelKey,
				value,
				timestamp,
				timer: cause.timer,
				scenario: cause.scenario,
				origin,
				action
			});
		})
	;

	return rows;
};

// scrive nello storico i canali dei dispositivi aggiornati; un errore si registra e non ferma chi aggiorna la cache
export const saveStoricalDeviceData = (updates: {device: DeviceType; channels: DeviceStatusChannel[]}[]): Promise<void> => {

	let rows: StoricalDeviceDataRow[] = [];
	updates
		.forEach((update: {device: DeviceType; channels: DeviceStatusChannel[]}) => {
			rows.push(...storicalRowsToWrite(update.device, update.channels));
		})
	;

	return (
		addStoricalDeviceData(rows)
			.then(() => undefined)
			.catch((e: any) => {
				log('errore in saveStoricalDeviceData: scrittura dello storico dei canali');
				log(e);
				return undefined;
			})
	);
};

// all'avvio: l'ultima riga di ogni canale torna in status, lastTime e, per i sensori, value; la memoria delle
// scritture riparte da queste righe. I canali senza storico restano null
export const applyStoricalDeviceData = (device: DeviceType, rows: StoricalDeviceDataRow[]): DeviceType => {

	let status: DeviceType['status'] = [...device.status];
	let lastTime: DeviceType['lastTime'] = [...device.lastTime];
	let restored: boolean = false;

	rows
		.filter((row: StoricalDeviceDataRow) => ''+ row.device === ''+ device.id)
		.forEach((row: StoricalDeviceDataRow) => {
			let index: number = device.channel.indexOf(row.channelKey);
			if( index < 0 ) {
				return;
			}

			let value: DeviceType['status'][number] = null;
			try {
				value = JSON.parse(row.value);
			}
			catch (e: any) {
				log(`errore in applyStoricalDeviceData: valore non leggibile del canale ${ row.channelKey } del dispositivo ${ row.device }`);
				log(e);
				return;
			}

			status[index] = value;
			lastTime[index] = row.timestamp;
			restored = true;
			lastStoricalWrites.set(storicalKey(device.id, row.channelKey), {value: row.value, timestamp: row.timestamp});
		})
	;

	if( !restored ) {
		return device;
	}

	if( Array.isArray((device as Partial<SensorType>).value) ) {
		return {...device, status, lastTime, value: [...status]} as SensorType;
	}

	return {...device, status, lastTime};
};
