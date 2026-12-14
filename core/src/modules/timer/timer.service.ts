import {EventTimerType, FullTimerType, TimerEntity, TimerType} from "./timer.models";
import {
	eraseTimers,
	getExistingDevices,
	getTimerDevices,
	getTimers,
	getTimerSlots,
	replaceTimerDevices,
	saveTimer,
	setEnableTimer,
	TimerDeviceRowType,
	TimerTargetDeviceType,
	updateTimerWithSlots
} from "./timer.repository";
import {getItalianHolidays, HolidayType} from "../../utils/time-utils";
import moment from "moment";
import {
	CALENDAR_DATE_FORMAT_IT,
	CALENDAR_MOMENT_DATE_FORMAT_IT,
	CALENDAR_MOMENT_DATE_FORMAT_YEARS,
	CALENDAR_MOMENT_DATE_NO_YEAR_IT, CALENDAR_MOMENT_DATE_PROGRESSIVE_FORMAT,
	CALENDAR_MOMENT_DATE_TIME_PROGRESSIVE_FORMAT
} from "../../constants";
import {cachedDeviceIdsInZone, getDeviceFromCacheOrDb} from "../device/device.service";
import {executePromiseSequence} from "../../utils/promise-utils";
import {DeviceType} from "../device/device.model";
import {SHELLY_RELAY_CURTAIN_TYPES} from "../device/device.mapper";
import {log} from "../../utils/utils";

// giorni della settimana (indice 0 = lunedì) come maschera di bit nella colonna weeks:
// Lun 1, Mar 2, Mer 4, Gio 8, Ven 16, Sab 32, Dom 64
export const weekDaysToWeeks = (weekDays: boolean[]): number => (
	weekDays.reduce((total: number, active: boolean, dayIndex: number) => total + (active ? 2 ** dayIndex : 0), 0)
);

// inverso di weekDaysToWeeks: stessa posizione dei bit, indice 0 = lunedì
export const weeksToWeekDays = (weeks: number): boolean[] => (
	Array.from({ length: 7 }, (_, dayIndex: number) => Math.floor(weeks / 2 ** dayIndex) % 2 === 1)
);

// date escluse scelte dall'utente in formato YYYYMMDD separate da virgola; null se una data non è valida
export const avoidDatesToExclusions = (avoidDates: (Date | number | string)[]): string | null => {
	// stringhe solo ISO (YYYY-MM-DD), in modo stretto: niente ripiego su Date()
	const dates = avoidDates.map((date: Date | number | string) => (typeof date === 'string') ? moment(date, moment.ISO_8601, true) : moment(date));
	return (
		dates.some((date) => !date.isValid())
			? null
			: Array.from(new Set(dates.map((date) => date.format('YYYYMMDD')))).join(',')
	);
}

// inverso di avoidDatesToExclusions: date ISO YYYY-MM-DD per la PWA
export const exclusionsToAvoidDates = (exclusions: string | null): string[] => (
	String(exclusions || '')
		.split(',')
		.filter((date: string) => date.trim() !== '')
		.map((date: string) => moment(date.trim(), 'YYYYMMDD').format(CALENDAR_MOMENT_DATE_FORMAT_YEARS))
);

// minuto della giornata (0..1440) in 'HHmm'; 1440 diventa '2400', la fine della giornata
const minuteToHHmm = (minute: number): string => (
	`${String(Math.floor(minute / 60)).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}`
);

// slot [inizio, fine) dai minuti attivi: la fine è il primo minuto spento,
// '2400' se lo slot arriva a mezzanotte (il false finale chiude l'ultimo slot aperto)
export const dayMinutesToSlots = (dayMinutes: boolean[]): {trigger_time: string; slot_until: string}[] => (
	[...dayMinutes, false]
		.reduce(
			(acc: {slots: {trigger_time: string; slot_until: string}[]; begin: number | null}, active: boolean, minute: number) => {
				if( active && acc.begin === null ) {
					return {slots: acc.slots, begin: minute};
				}
				if( !active && acc.begin !== null ) {
					return {slots: [...acc.slots, {trigger_time: minuteToHHmm(acc.begin), slot_until: minuteToHHmm(minute)}], begin: null};
				}
				return acc;
			},
			{slots: [], begin: null}
		)
		.slots
);

// uno slot che finisce a '2400' e uno che inizia a '0000' sono lo stesso intervallo a cavallo
// della mezzanotte: se il timer vale in entrambi i giorni, lo stacco delle 24:00 e l'avvio
// delle 00:00 del giorno dopo non vanno eseguiti (regola per lo scheduler)
export const isMidnightContinuous = (slots: {trigger_time: string | number | Date; slot_until: string | number | Date}[]): boolean => (
	slots.some((slot) => ''+ slot.slot_until === '2400')
	&& slots.some((slot) => ''+ slot.trigger_time === '0000')
);

export const saveNewTimer = (newTimer: TimerType): Promise<EventTimerType[]> => {
	
	log('service create new timer');
	
	/*
	Entity = {
		@name,
		@weeks,
		@begin,
		@finish,
		@payload
	}
	
	DTO = {
		  "name": "timer",
		  "dayMinutes": [
		    false,
		    false,
			...
		    false,
		    false
		  ],
		  "start": "01/01",
		  "end": "31/12",
		  "dateFormat": "mmdd",
		  "weekDays": [
		    true,
		    true,
		    false,
		    true,
		    true,
		    false,
		    false
		  ],
		  "avoidDate": [],
		  "isHolidays": true,
		  "dayMinutesPack": "AAAAAAAAAAAAAAAAAAAA/8AAA//////////AD/wA////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/8AP/AAAP/////////////////////AD/wAAAAAAAAAAAAAAAAAAAAA"
		}
	 */
	
	let timerEntity: TimerEntity = {
		id: 0,
		name: newTimer.name,
		weeks: 0,
		begin: ''+ newTimer.start,
		finish: ''+ newTimer.end,
		payload: ''+ newTimer.dayMinutesPack,
		exclusions: '',  // newTimer.avoidDate.join(','),
		is_holidays: (!!newTimer.isHolidays)
						? 1 // (((''+ newTimer.isHolidays).trim().toLowerCase() === 'true') ? 1 : 0)
						: 0
		}
	
	// is_holidays = 1: il timer vale anche nei festivi; 0: nei festivi non parte.
	// I festivi non vanno nelle esclusioni: si calcolano quando il timer scatta
	const exclusions: string | null = avoidDatesToExclusions(newTimer.avoidDate || []);
	if( exclusions === null ) {
		return Promise.reject(new Error('date escluse del timer non valide'));
	}
	timerEntity.exclusions = exclusions;
	
	log('gestite le holidays');
	
	
	timerEntity.weeks = weekDaysToWeeks(newTimer.weekDays);
	log('gestite le week days');
	log(newTimer.weekDays);
	log(timerEntity.weeks);
	
	// calcolo degli eventi di avvio e stacco del singolo timer
	
	let eventsTimer: EventTimerType[] =
		dayMinutesToSlots(newTimer.dayMinutes)
			.map((slot: {trigger_time: string; slot_until: string}) => ({id: 0, timer: 0, ...slot}))
	;
	
	log('range');
	log(
		newTimer.dayMinutes
			.map((m: boolean) => !!m ? '|': '.')
			.join('')
	);
	log(eventsTimer);
	
	log('BL new timer completata');
	log( timerEntity );
	
	return (
		saveTimer(timerEntity, eventsTimer)
			.then((eventsTimer: EventTimerType[]) => eventsTimer)
			.catch((e: any) => Promise.reject(e))
	);
	
}


export const enableTimer = ( id: number ): Promise<boolean> => {
	log('edit timer | toggle > abilita');
	return setEnableTimer(id, 1)
}

export const disableTimer = ( id: number ): Promise<boolean> => {
	log('edit timer | toggle - disabilita');
	return setEnableTimer(id, 0)
}


// modifica nome, periodo, giorni, festivi e slot del timer; i dispositivi associati passano ai nuovi slot
export const updateTimer = ( id: number, timer: TimerType ): Promise<EventTimerType[]> => {
	log('edit timer | update > salva');

	if( !Number.isInteger(id) || id <= 0 ) {
		return Promise.reject(new Error('id del timer da modificare non valido'));
	}
	if( !Array.isArray(timer.dayMinutes) || !Array.isArray(timer.weekDays) ) {
		return Promise.reject(new Error('minuti o giorni del timer da modificare non validi'));
	}
	const exclusions: string | null = avoidDatesToExclusions(timer.avoidDate || []);
	if( exclusions === null ) {
		return Promise.reject(new Error('date escluse del timer da modificare non valide'));
	}

	let timerEntity: TimerEntity = {
		id,
		name: timer.name,
		weeks: weekDaysToWeeks(timer.weekDays),
		begin: ''+ timer.start,
		finish: ''+ timer.end,
		payload: ''+ timer.dayMinutesPack,
		exclusions,
		is_holidays: (!!timer.isHolidays) ? 1 : 0
	}

	let eventsTimer: EventTimerType[] =
		dayMinutesToSlots(timer.dayMinutes)
			.map((slot: {trigger_time: string; slot_until: string}) => ({id: 0, timer: id, ...slot}))
	;

	return (
		Promise.all([getTimerSlots(id), getTimerDevices(id)])
			.then(([rows, devices]: [{timer: number; slot: number | null}[], TimerDeviceRowType[]]) => {
				if( rows.length === 0 ) {
					return Promise.reject(new Error('timer da modificare inesistente'));
				}
				// senza slot le azioni non hanno dove stare e le associazioni andrebbero perse
				if( eventsTimer.length === 0 && devices.length > 0 ) {
					return Promise.reject(new Error('il timer modificato non ha slot ma ha dispositivi associati'));
				}
				return updateTimerWithSlots(timerEntity, eventsTimer, devices);
			})
			.catch((e: any) => {
				log('errore in updateTimer: lettura o scrittura del timer');
				log(e);
				return Promise.reject(e);
			})
	);
}


export const searchTimers = (
	timerParams: {
		idf?: number;
		idt?: number;
		pagesize: number;
		pagenumber: number;
		name?: string;
		is_holidays?: number;
	},
	slotParams: {startat?: string; stopat?: string;}
): Promise<FullTimerType[]> => {
	
	log('service dei timers');
	
	return (
		getTimers({...timerParams, ...slotParams})
			.then((rows: any[]) => {
				
				// log('timers estratti');
				// log(rows);
				
				let resultTimers: FullTimerType[] = [];
				rows
					.forEach((row: any) => {
						if( resultTimers.map((rt: FullTimerType) => rt.id).includes(row.id) ) {
							let timerRow: FullTimerType | undefined = resultTimers.find((rt: FullTimerType) => rt.id === row.id);
							if(!!timerRow) {
								timerRow.slots.push({
									id: row.slot_id,
									timer: row.id,
									trigger_time: row.trigger_time,
									slot_until: row.slot_until
								});
							}
							else {
								// non dovrebbe popter accadere MAI
							}
						}
						else {
							
							resultTimers.push({
								id: row.id,
								name: row.name,
								weekDays:
									weeksToWeekDays(parseInt(''+ row.weeks))
								,
								start: moment( row.begin, CALENDAR_MOMENT_DATE_NO_YEAR_IT ).format( CALENDAR_MOMENT_DATE_NO_YEAR_IT ),
								end: moment( row.finish, CALENDAR_MOMENT_DATE_NO_YEAR_IT ).format( CALENDAR_MOMENT_DATE_NO_YEAR_IT ),
								avoidDate: exclusionsToAvoidDates(row.exclusions),
								dateFormat: CALENDAR_MOMENT_DATE_NO_YEAR_IT,
								dayMinutesPack: row.payload,
								enabled: row.enabled,
								note: row.note,
								isHolidays: row.is_holidays,
								slots: [{
									id: row.slot_id,
									timer: row.id,
									trigger_time: row.trigger_time,
									slot_until: row.slot_until
								}],
								dayMinutes: [],
								devices: []
							});
							
						}
				});
				log('service finito');
				
				// dispositivi associati a ogni timer
				return Promise.all([
					resultTimers,
					Promise.all(
						resultTimers
							.map((resultTimer: FullTimerType) => getTimerDevices(resultTimer.id))
					)
				]);
			})
			.then(([resultTimers, timersDevices]: [FullTimerType[], TimerDeviceRowType[][]]) => {
				
				let deviceIDs: number[] = [];
				timersDevices
					.forEach((timerDevices: TimerDeviceRowType[]) => {
						timerDevices
							.forEach((timerDevice: TimerDeviceRowType) => {
								if( !deviceIDs.includes(timerDevice.device) ) {
									deviceIDs.push(timerDevice.device);
								}
							})
						;
					})
				;
				
				// un dispositivo che non si legge non deve far fallire l'elenco dei timer
				return Promise.all([
					resultTimers,
					timersDevices,
					Promise.allSettled(
						deviceIDs
							.map((id: number) => getDeviceFromCacheOrDb(id))
					)
				]);
			})
			.then(([resultTimers, timersDevices, readDevices]: [FullTimerType[], TimerDeviceRowType[][], PromiseSettledResult<DeviceType>[]]) => {
				
				let devices: DeviceType[] = [];
				readDevices
					.forEach((readDevice: PromiseSettledResult<DeviceType>) => {
						if( readDevice.status === 'fulfilled' ) {
							devices.push(readDevice.value);
						}
					})
				;
				
				resultTimers
					.forEach((resultTimer: FullTimerType, timerIndex: number) => {
						timersDevices[timerIndex]
							.forEach((timerDevice: TimerDeviceRowType) => {
								let device: DeviceType | undefined = devices.find((d: DeviceType) => parseInt(''+ d.id) === timerDevice.device);
								// un dispositivo con più canali compare una volta sola
								if( !!device && !resultTimer.devices.includes(device) ) {
									resultTimer.devices.push(device);
								}
							})
						;
					})
				;
				
				return resultTimers;
			})
			.catch((e: any) => {
				log('errore in searchTimers: timer, slot e dispositivi associati');
				log(e);
				return Promise.reject(e)
			})
	);
}


export const deleteTimers = (ids: string) => {
	const timerIds = Array.from(new Set(
		String(ids || '')
			.split(',')
			.map((id: string) => parseInt(id.trim()))
			.filter((id: number) => Number.isInteger(id) && id > 0)
	));
	
	return (
		eraseTimers(timerIds)
	)
}


// azioni dei timer sugli attuatori: accensione all'inizio di ogni slot, spegnimento alla fine
const TIMER_START_ACTION: string = 'POWER:ON;1';
const TIMER_END_ACTION: string = 'POWER:OFF;1';
// tapparella tramite relè: lo Shelly spegne da solo l'uscita dopo 0,5 s, quindi ogni azione è un'accensione (impulso)
const TIMER_CURTAIN_PULSE_ACTION: string = 'POWER:ON;1';
// robot aspirapolvere (Vito, 21/11): avvio della pulizia all'inizio dello slot, ritorno alla base alla fine
const TIMER_ROBOT_VACUUM_START_ACTION: string = 'SET:true;1';
const TIMER_ROBOT_VACUUM_END_ACTION: string = 'SET:chargego;1';

// id dei dispositivi separati da virgola: interi positivi, senza doppioni
const parseTimerDeviceIDs = (devicesID: string): number[] => (
	Array.from(new Set(
		String(devicesID || '')
			.split(',')
			.map((id: string) => parseInt(id.trim()))
			.filter((id: number) => Number.isInteger(id) && id > 0)
	))
);

// tapparelle tramite relè del timer: id da aprire o chiudere all'inizio (In) e alla fine (Out) dello slot
export type TimerCurtainsIDType = {openIn?: string; closeIn?: string; openOut?: string; closeOut?: string};
type TimerCurtainIDsType = {openIn: number[]; closeIn: number[]; openOut: number[]; closeOut: number[]};

// righe di una tapparella tramite relè: per ogni canale (open, close) l'impulso all'inizio e/o alla fine dello slot;
// un canale senza azioni non ha righe
const relayCurtainTimerRows = (deviceID: number, curtainIDs: TimerCurtainIDsType): TimerDeviceRowType[] => (
	[
		{
			device: deviceID,
			mapping: 'open',
			payload_in: curtainIDs.openIn.includes(deviceID) ? TIMER_CURTAIN_PULSE_ACTION : null,
			payload_out: curtainIDs.openOut.includes(deviceID) ? TIMER_CURTAIN_PULSE_ACTION : null
		},
		{
			device: deviceID,
			mapping: 'close',
			payload_in: curtainIDs.closeIn.includes(deviceID) ? TIMER_CURTAIN_PULSE_ACTION : null,
			payload_out: curtainIDs.closeOut.includes(deviceID) ? TIMER_CURTAIN_PULSE_ACTION : null
		}
	]
		.filter((row: TimerDeviceRowType) => !!row.payload_in || !!row.payload_out)
);

// associa al timer gli attuatori indicati (id separati da virgola), sostituendo quelli di prima:
// su ogni loro canale di stato accensione all'inizio e spegnimento alla fine di tutti gli slot.
// I dispositivi non comandabili o senza canali di stato si scartano. Le tapparelle tramite relè
// ricevono invece solo gli impulsi indicati in curtainsID (openIn, closeIn, openOut, closeOut), il robot
// aspirapolvere l'avvio della pulizia all'inizio e il ritorno alla base alla fine.
// Restituisce gli id dei dispositivi associati
export const saveTimerDevices = (timerID: number, devicesID: string, curtainsID: TimerCurtainsIDType = {}): Promise<number[]> => {
	
	if( !Number.isInteger(timerID) || timerID <= 0 ) {
		return Promise.reject(new Error('id del timer non valido'));
	}
	
	let deviceIDs: number[] = parseTimerDeviceIDs(devicesID);
	let curtainIDs: TimerCurtainIDsType = {
		openIn: parseTimerDeviceIDs(''+ (curtainsID.openIn || '')),
		closeIn: parseTimerDeviceIDs(''+ (curtainsID.closeIn || '')),
		openOut: parseTimerDeviceIDs(''+ (curtainsID.openOut || '')),
		closeOut: parseTimerDeviceIDs(''+ (curtainsID.closeOut || ''))
	};
	
	
	return (
		Promise.all([
			getTimerSlots(timerID),
			getExistingDevices(deviceIDs)
		])
			.then(([timerSlots, targetDevices]: [{timer: number; slot: number | null}[], TimerTargetDeviceType[]]) => {
				
				if( timerSlots.length === 0 ) {
					return Promise.reject(new Error('timer inesistente'));
				}
				
				if( timerSlots.every((timerSlot: {timer: number; slot: number | null}) => timerSlot.slot === null) ) {
					return Promise.reject(new Error('il timer non ha slot a cui associare le azioni'));
				}
				
				let targetDeviceIDs: number[] =
					targetDevices
						.map((targetDevice: TimerTargetDeviceType) => targetDevice.id)
				;
				let missingDeviceIDs: number[] =
					deviceIDs
						.filter((id: number) => !targetDeviceIDs.includes(id))
				;
				if( missingDeviceIDs.length > 0 ) {
					return Promise.reject(new Error(`dispositivi inesistenti: ${ missingDeviceIDs.join(',') }`));
				}
				
				// i sensori non ricevono comandi
				let notActuatorIDs: number[] =
					targetDevices
						.filter((targetDevice: TimerTargetDeviceType) => targetDevice.category !== 'ACTUATOR' && targetDevice.category !== 'SENSOR_ACTUATOR')
						.map((targetDevice: TimerTargetDeviceType) => targetDevice.id)
				;
				if( notActuatorIDs.length > 0 ) {
					
					log(`ci sono device che si vogliono aggiungere al timer ${ timerID } che non sono actuators: ${ notActuatorIDs.join(',') }`);
					targetDevices = targetDevices.filter((targetDevice: TimerTargetDeviceType) => !notActuatorIDs.includes(targetDevice.id));
					
					// return Promise.reject(new Error(`dispositivi non comandabili dai timer: ${ notActuatorIDs.join(',') }`));
				}
				
				// tapparelle tramite relè (decisione di Vito del 25/10): canali open e close STATE, comandati solo
				// all'inizio o alla fine dello slot indicati nelle quattro liste, non con accensione e spegnimento
				let relayCurtainIDs: number[] =
					targetDevices
						.filter((targetDevice: TimerTargetDeviceType) => SHELLY_RELAY_CURTAIN_TYPES.includes(''+ targetDevice.type))
						.map((targetDevice: TimerTargetDeviceType) => targetDevice.id)
				;
				let curtainActionIDs: number[] = [
					...curtainIDs.openIn,
					...curtainIDs.closeIn,
					...curtainIDs.openOut,
					...curtainIDs.closeOut
				];
				
				let notCurtainIDs: number[] = Array.from(new Set(
					curtainActionIDs
						.filter((id: number) => !relayCurtainIDs.includes(id))
				));
				if( notCurtainIDs.length > 0 ) {
					return Promise.reject(new Error(`apertura o chiusura per dispositivi che non sono tapparelle tramite relè del timer: ${ notCurtainIDs.join(',') }`));
				}
				
				let conflictCurtainIDs: number[] = Array.from(new Set([
					...curtainIDs.openIn.filter((id: number) => curtainIDs.closeIn.includes(id)),
					...curtainIDs.openOut.filter((id: number) => curtainIDs.closeOut.includes(id))
				]));
				if( conflictCurtainIDs.length > 0 ) {
					return Promise.reject(new Error(`tapparelle da aprire e chiudere nello stesso momento: ${ conflictCurtainIDs.join(',') }`));
				}
				
				let withoutCurtainActionIDs: number[] =
					relayCurtainIDs
						.filter((id: number) => !curtainActionIDs.includes(id))
				;
				if( withoutCurtainActionIDs.length > 0 ) {
					log(`ci sono tapparelle che si vogliono aggiungere al timer ${ timerID } senza apertura né chiusura: ${ withoutCurtainActionIDs.join(',') }`);
					targetDevices = targetDevices.filter((targetDevice: TimerTargetDeviceType) => !withoutCurtainActionIDs.includes(targetDevice.id));
				}
				
				let withoutChannelIDs: number[] =
					targetDevices
						.filter((targetDevice: TimerTargetDeviceType) => targetDevice.channelKeys.length === 0)
						.map((targetDevice: TimerTargetDeviceType) => targetDevice.id)
				;
				if( withoutChannelIDs.length > 0 ) {
					log(`ci sono device che si vogliono aggiungere al timer ${ timerID } che non hanno canali adatti: ${ withoutChannelIDs.join(',') }`);
					targetDevices = targetDevices.filter((targetDevice: TimerTargetDeviceType) => !withoutChannelIDs.includes(targetDevice.id));
					// return Promise.reject(new Error(`dispositivi senza canali di stato: ${ withoutChannelIDs.join(',') }`));
				}
				
				// una riga per ogni canale di stato di ogni dispositivo; per le tapparelle tramite relè solo i canali con impulsi,
				// per il robot aspirapolvere la pulizia (cleaning) e il modo (mode)
				let timerDevices: TimerDeviceRowType[] = [];
				targetDevices
					.forEach((targetDevice: TimerTargetDeviceType) => {

						if( relayCurtainIDs.includes(targetDevice.id) ) {
							timerDevices.push(...relayCurtainTimerRows(targetDevice.id, curtainIDs));
							return;
						}

						// robot aspirapolvere: SET:true sulla pulizia all'inizio, SET:chargego sul modo alla fine (Vito, 21/11)
						if( ''+ targetDevice.type === 'ROBOT_VACUUM' ) {
							timerDevices.push(
								{
									device: targetDevice.id,
									mapping: 'cleaning',
									payload_in: TIMER_ROBOT_VACUUM_START_ACTION,
									payload_out: null
								},
								{
									device: targetDevice.id,
									mapping: 'mode',
									payload_in: null,
									payload_out: TIMER_ROBOT_VACUUM_END_ACTION
								}
							);
							return;
						}

						targetDevice.channelKeys
							.forEach((channelKey: string) => {
								timerDevices.push({
									device: targetDevice.id,
									mapping: channelKey,
									payload_in: TIMER_START_ACTION,
									payload_out: TIMER_END_ACTION
								});
							})
						;
					})
				;
				
				let associatedDeviceIDs: number[] =
					targetDevices
						.map((targetDevice: TimerTargetDeviceType) => targetDevice.id)
				;

				return Promise.all([associatedDeviceIDs, replaceTimerDevices(timerID, timerDevices)]);
			})
			.then(([associatedDeviceIDs]: [number[], unknown]) => associatedDeviceIDs)
			.catch((e: any) => {
				log('errore in saveTimerDevices');
				log(e);
				return Promise.reject(e);
			})
	);
}

// come saveTimerDevices, ma restituisce i DeviceType associati: la PWA conosce solo DeviceType
export const setTimerDevices = (timerID: number, devicesID: string, curtainsID: TimerCurtainsIDType = {}): Promise<DeviceType[]> => (
	saveTimerDevices(timerID, devicesID, curtainsID)
		.then((deviceIDs: number[]) => Promise.all(
			deviceIDs
				.map((id: number) => getDeviceFromCacheOrDb(id))
		))
		.catch((e: any) => {
			log('errore in setTimerDevices: DeviceType dei dispositivi associati');
			log(e);
			return Promise.reject(e);
		})
);
