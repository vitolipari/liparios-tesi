import moment from "moment";
import {TimerAgendaEntryType, TimerAgendaRowType} from "./timer.models";
import {getTimerAgendaRows} from "./timer.repository";
import {isMidnightContinuous, weeksToWeekDays} from "./timer.service";
import {getItalianHolidays, HolidayType} from "../../utils/time-utils";
import {dateInTimeZone, decimalHourInTimeZone} from "../sun/sun.service";
import {act} from "../device/device.service";
import {executePromiseSequence} from "../../utils/promise-utils";
import {log} from "../../utils/utils";

// oltre questo ritardo reale fra due tick i minuti persi non si recuperano (Core sospeso o fermo)
const MAX_CATCH_UP_MILLISECONDS: number = 5 * 60 * 1000;
// margine dopo l'inizio del minuto, perché il tick non cada ancora nel minuto precedente (anche quello degli scenari)
export const TICK_MARGIN_MILLISECONDS: number = 500;

type SchedulerStateType = {
	date: string;           // giorno della casa YYYY-MM-DD dell'agenda caricata
	minute: number;         // ultimo minuto della giornata (0..1439) già elaborato
	tickAt: number;         // istante reale dell'ultimo tick, in millisecondi
	agenda: Map<number, TimerAgendaEntryType[]>;
};

let schedulerState: SchedulerStateType | null = null;


// 'HHmm' in minuto della giornata: '0700' = 420, '2400' = 1440
export const hhmmToMinute = (hhmm: string): number => (
	parseInt(String(hhmm).slice(0, 2)) * 60 + parseInt(String(hhmm).slice(2, 4))
);

// 'DD/MM' in numero MMDD, per confrontare date senza anno; null se assente o non valida
const dayMonthToNumber = (value: string | null): number | null => {
	const match = /^(\d{2})\/(\d{2})$/.exec(String(value || '').trim());
	return !match ? null : parseInt(match[2]) * 100 + parseInt(match[1]);
};

// minuti interi da first a last compresi; vuoto se first > last
const minuteRange = (first: number, last: number): number[] => (
	first > last ? [] : Array.from({length: last - first + 1}, (_, index: number) => first + index)
);


// il timer vale nel giorno (YYYY-MM-DD) se: il giorno della settimana è attivo, la data cade nella
// validità senza anno (anche a cavallo di capodanno), non è esclusa e, se festiva, is_holidays = 1
export const isTimerActiveOn = (
	timer: {weeks: number; begin: string | null; finish: string | null; exclusions: string | null; is_holidays: number},
	date: string
): boolean => {
	const day = moment(date, 'YYYY-MM-DD', true);
	const current: number = (day.month() + 1) * 100 + day.date();
	const begin: number | null = dayMonthToNumber(timer.begin);
	const finish: number | null = dayMonthToNumber(timer.finish);
	const inValidity: boolean =
		(begin === null || finish === null)
			? true
			: (begin <= finish)
				? (current >= begin && current <= finish)
				: (current >= begin || current <= finish)
	;
	const excluded: boolean = String(timer.exclusions || '').split(',').map((d: string) => d.trim()).includes(day.format('YYYYMMDD'));
	const holiday: boolean = getItalianHolidays(day.year()).some((h: HolidayType) => h.date === date);

	return (
		day.isValid()
		&& weeksToWeekDays(timer.weeks)[day.isoWeekday() - 1]
		&& inValidity
		&& !excluded
		&& (timer.is_holidays === 1 || !holiday)
	);
};


// conflitti nello stesso minuto sullo stesso dispositivo (Report 3): per ogni tipo d'azione resta
// quella con priorità più alta (a parità la prima), poi si eseguono per priorità crescente
export const resolveActions = (actions: string[]): string[] => {
	
	let bestByType: Map<string, {action: string; priority: number}> = new Map();
	actions
		.forEach((action: string) => {
			let type: string = action.split(':')[0].trim();
			let priority: number = parseInt(action.split(';')[1]) || 0;
			let best = bestByType.get(type);
			if( !best || priority > best.priority ) {
				bestByType.set(type, {action, priority});
			}
		})
	;
	
	return (
		Array.from(bestByType.values())
			.sort((a, b) => a.priority - b.priority)
			.map((best) => best.action)
	);
}


// agenda del giorno: minuto → azioni risolte per dispositivo e canale.
// Lo stacco delle 24:00 di ieri si esegue alle 00:00 di oggi; con la continuità a mezzanotte
// (isMidnightContinuous) lo stacco di ieri e l'avvio delle 00:00 di oggi si saltano entrambi
export const buildDayAgenda = (rows: TimerAgendaRowType[], date: string): Map<number, TimerAgendaEntryType[]> => {
	
	const yesterday: string = moment(date, 'YYYY-MM-DD').subtract(1, 'day').format('YYYY-MM-DD');
	let agenda: Map<number, TimerAgendaEntryType[]> = new Map();
	
	// aggiunge un'azione al minuto, sul dispositivo e canale indicati
	const addAction = (minute: number, row: TimerAgendaRowType, action: string): void => {
		let entries: TimerAgendaEntryType[] = agenda.get(minute) || [];
		let entry = entries.find((e: TimerAgendaEntryType) => e.device === row.device && e.channel === row.mapping);
		if( !!entry ) {
			entry.actions.push(action);
			entry.slots[action] = entry.slots[action] ?? row.event_timer;
		}
		else {
			entries.push({device: row.device as number, channel: row.mapping, actions: [action], slots: {[action]: row.event_timer}});
		}
		agenda.set(minute, entries);
	};
	
	Array.from(new Set(rows.map((row: TimerAgendaRowType) => row.timer)))
		.forEach((timer: number) => {
			
			let timerRows: TimerAgendaRowType[] = rows.filter((row: TimerAgendaRowType) => row.timer === timer);
			let continuous: boolean = isMidnightContinuous(timerRows);
			let activeYesterday: boolean = isTimerActiveOn(timerRows[0], yesterday);
			let activeToday: boolean = isTimerActiveOn(timerRows[0], date);
			
			timerRows
				.filter((row: TimerAgendaRowType) => row.device !== null)
				.forEach((row: TimerAgendaRowType) => {
					
					// avvio di oggi; alle 00:00 si salta se prosegue lo slot di ieri
					if( activeToday && !!row.payload_in && !(row.trigger_time === '0000' && continuous && activeYesterday) ) {
						addAction(hhmmToMinute(row.trigger_time), row, row.payload_in);
					}
					
					// stacco di oggi prima di mezzanotte
					if( activeToday && !!row.payload_out && row.slot_until !== '2400' ) {
						addAction(hhmmToMinute(row.slot_until), row, row.payload_out);
					}
					
					// stacco delle 24:00 di ieri; si salta se lo slot prosegue oggi
					if( activeYesterday && !!row.payload_out && row.slot_until === '2400' && !(continuous && activeToday) ) {
						addAction(0, row, row.payload_out);
					}
					
				})
			;
		})
	;
	
	// risoluzione dei conflitti dopo aver raccolto tutte le azioni del minuto
	agenda
		.forEach((entries: TimerAgendaEntryType[]) => {
			entries.forEach((entry: TimerAgendaEntryType) => {
				entry.actions = resolveActions(entry.actions);
			});
		})
	;
	
	return agenda;
}


// giorno e minuto correnti nel fuso della casa (LIPARIOS_TIME_ZONE); li usa anche il motore degli scenari
export const nowInHouse = (): {date: string; minute: number} => {
	const timeZone: string = process.env.LIPARIOS_TIME_ZONE?.trim() || 'Europe/Rome';
	const now: Date = new Date();
	return {
		date: dateInTimeZone(now, timeZone),
		minute: Math.round(decimalHourInTimeZone(now, timeZone) * 60)
	};
};

// carica le righe dei timer abilitati e costruisce l'agenda del giorno
const loadDayAgenda = (date: string): Promise<Map<number, TimerAgendaEntryType[]>> => (
	getTimerAgendaRows()
		.then((rows: TimerAgendaRowType[]) => buildDayAgenda(rows, date))
		.catch((e: any) => {
			log(`errore in loadDayAgenda: agenda del ${date}`);
			log(e);
			return Promise.reject(e);
		})
);

// esegue le azioni di un minuto: dispositivi in parallelo, azioni dello stesso dispositivo in sequenza
// (interrotte al primo errore); ad act passa TIPO:VALORE senza priorità e lo slot, che va nello storico
const executeAgendaMinute = (agenda: Map<number, TimerAgendaEntryType[]>, minute: number): Promise<void> => (
	Promise.allSettled(
		(agenda.get(minute) || [])
			.map((entry: TimerAgendaEntryType) => {
				log(`timer al minuto ${minute}: dispositivo ${entry.device} canale ${entry.channel ?? '-'} azioni ${entry.actions.join(' ')}`);
				return executePromiseSequence(
					entry.actions
						.map((action: string) => () => act(
							entry.device,
							entry.channel || '',
							action.split(';')[0].trim(),
							{timer: entry.slots[action] ?? null, scenario: null}
						))
				);
			})
	)
		.then(() => undefined)
		.catch((e: any) => {
			log(`errore in executeAgendaMinute: minuto ${minute}`);
			log(e);
			return undefined;
		})
);

// esegue in ordine i minuti indicati
const executeAgendaMinutes = (agenda: Map<number, TimerAgendaEntryType[]>, minutes: number[]): Promise<void> => (
	minutes.reduce(
		(chain: Promise<void>, minute: number) => chain.then(() => executeAgendaMinute(agenda, minute)),
		Promise.resolve()
	)
		.catch((e: any) => {
			log('errore in executeAgendaMinutes: sequenza dei minuti');
			log(e);
			return Promise.reject(e);
		})
);

// un tick: elabora i minuti dell'orologio della casa in (ultimo elaborato, adesso].
// Se l'ora legale salta in avanti si eseguono anche i minuti saltati; se torna indietro non si
// riesegue nulla. Dopo un ritardo reale oltre MAX_CATCH_UP_MILLISECONDS il recupero si salta.
// A cambio di giorno si chiudono i minuti rimasti di ieri e si carica l'agenda di oggi.
const tick = (): Promise<void> => {
	const state: SchedulerStateType | null = schedulerState;
	if( !state ) {
		return Promise.resolve();
	}
	
	const now = nowInHouse();
	const tickAt: number = Date.now();
	const late: boolean = (tickAt - state.tickAt) > MAX_CATCH_UP_MILLISECONDS;
	
	if( now.date === state.date ) {
		const minutes: number[] = late ? [] : minuteRange(state.minute + 1, now.minute);
		schedulerState = {...state, minute: Math.max(state.minute, now.minute), tickAt};
		return executeAgendaMinutes(state.agenda, minutes);
	}
	
	return (
		executeAgendaMinutes(state.agenda, late ? [] : minuteRange(state.minute + 1, 1439))
			.then(() => loadDayAgenda(now.date))
			.then((agenda: Map<number, TimerAgendaEntryType[]>) => {
				schedulerState = {date: now.date, minute: now.minute, tickAt, agenda};
				return executeAgendaMinutes(agenda, late ? [] : minuteRange(0, now.minute));
			})
			.catch((e: any) => {
				log(`errore in tick: cambio di giorno al ${now.date}`);
				log(e);
				return undefined;
			})
	);
};

// programma il prossimo tick all'inizio del minuto successivo (setTimeout, non setInterval che deriva)
const scheduleNextTick = (): void => {
	const delay: number = 60000 - (Date.now() % 60000) + TICK_MARGIN_MILLISECONDS;
	setTimeout(() => {
		tick()
			.then(() => scheduleNextTick())
			.catch((e: any) => {
				log('errore in scheduleNextTick');
				log(e);
				scheduleNextTick();
			})
	}, delay).unref();
};

// avvia lo scheduler: agenda di oggi e primo tick; il minuto corrente si considera già elaborato
export const startTimerScheduler = (): Promise<void> => {
	const now = nowInHouse();
	return (
		loadDayAgenda(now.date)
			.then((agenda: Map<number, TimerAgendaEntryType[]>) => {
				schedulerState = {date: now.date, minute: now.minute, tickAt: Date.now(), agenda};
				log(`scheduler dei timer avviato: ${now.date}, ${agenda.size} minuti con azioni`);
				scheduleNextTick();
			})
			.catch((e: any) => {
				log('errore in startTimerScheduler');
				log(e);
				return Promise.reject(e);
			})
	);
};

// ricarica l'agenda del giorno dopo una modifica a timer o associazioni, senza toccare il minuto raggiunto
export const refreshTimerAgenda = (): Promise<void> => {
	const state: SchedulerStateType | null = schedulerState;
	if( !state ) {
		return Promise.resolve();
	}
	return (
		loadDayAgenda(state.date)
			.then((agenda: Map<number, TimerAgendaEntryType[]>) => {
				schedulerState = {...(schedulerState as SchedulerStateType), agenda};
			})
			.catch((e: any) => {
				log('errore in refreshTimerAgenda');
				log(e);
				return Promise.reject(e);
			})
	);
};
