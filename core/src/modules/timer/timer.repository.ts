import {
	DatabaseOperation,
	loadQuery,
	operateToDbByFile,
	operateTransactionToDb,
	readFromDbByFile
} from "../../services/database";
import {
	DeviceEventTimerActionType,
	EventTimerActionType,
	EventTimerType,
	TimerAgendaRowType,
	TimerEntity,
	TimerType
} from "./timer.models";
import {
	DELETE_EVENTS_TIMERS_SQL,
	DELETE_TIMERS_SQL,
	INSERT_EVENT_TIMER_SQL,
	DELETE_TIMERS_ACTIONS_SQL,
	DELETE_TIMERS_DEVICES_SQL,
	INSERT_TIMER_ACTIONS_SQL,
	INSERT_TIMER_DEVICE_SQL,
	INSERT_TIMER_SQL, SEARCH_ACTION,
	SEARCH_TIMER_SLOTS_SQL,
	SEARCH_TIMER_AGENDA_SQL,
	SEARCH_TIMER_DEVICES_SQL,
	SEARCH_EXISTING_DEVICES_SQL,
	SEARCH_DEVICE_EVENT_TIMER_ACTION,
	SEARCH_EVENT_TIMER,
	SEARCH_EVENT_TIMER_ACTION, SEARCH_TIMERS_SQL, UPDATE_TIMER_SQL
} from "./timer.sql";
import {listDevices} from "../device/device.service";
import {DeviceType} from "../device/device.model";
import {executePromiseSequence} from "../../utils/promise-utils";
import {log} from "../../utils/utils";

export const saveTimer = (timer: TimerEntity, eventsTimer: EventTimerType[]): Promise<EventTimerType[]> => (
	
	operateToDbByFile(INSERT_TIMER_SQL, timer)
		.then((result: any) => {
			
			log('timer salvato');
			log(result);
			
			eventsTimer =
				eventsTimer
					.map((eventTimer: EventTimerType) => {
						eventTimer.timer = result.lastInsertRowid;
						return eventTimer;
					})
			;
			
			return(
				executePromiseSequence(
					eventsTimer
						.map((eventTimer: EventTimerType) => {
							// log('salvataggio evento timer');
							// log(eventTimer);
							return (() => operateToDbByFile(INSERT_EVENT_TIMER_SQL, {...eventTimer}));
						})
				)
					.then((resultList: PromiseSettledResult<unknown>[]) => {
						if(resultList.some((result) => result.status === 'rejected')) {
							return Promise.reject(resultList.find((result) => result.status === 'rejected')?.reason);
						}
						log('eventi del timer salvato');
						log(eventsTimer);
						return eventsTimer;
					})
					.catch((e: any) => Promise.reject(e))
			)
		})
		
		
		// carica dati dal database
		// .then((result: any) => {
		// 	timer.id = result.lastInsertRowid;
		// 	Promise.allSettled([
		// 		Promise.resolve(timer),
		// 		readFromDbByFile(SEARCH_EVENT_TIMER, {}),
		// 		readFromDbByFile(SEARCH_EVENT_TIMER_ACTION, {}),
		// 		readFromDbByFile(SEARCH_DEVICE_EVENT_TIMER_ACTION, {}),
		// 		readFromDbByFile(SEARCH_ACTION, {}),
		// 		listDevices(),
		// 	])
		//
		// })
		//
		// .then(([timer, eventTimer, eventTimerAction, deviceEventTimerAction, actions, devices]) => {
		// 	eventTimer = (eventTimer.status === 'fulfilled') ? eventTimer.value : [];
		// 	eventTimerAction = (eventTimerAction.status === 'fulfilled') ? eventTimerAction.value : [];
		// 	deviceEventTimerAction = (deviceEventTimerAction.status === 'fulfilled') ? deviceEventTimerAction.value : [];
		// 	return ([timer, eventTimer, eventTimerAction, deviceEventTimerAction, actions, devices])
		// })
		
		// .then(([
		//        timer,
		//        eventTimer,
		//        eventTimerAction,
		//        deviceEventTimerAction,
		//        actions,
		//        devices
	    //    ]: [TimerType[], EventTimerType[], EventTimerActionType[], DeviceEventTimerActionType[], ActionType[], DeviceType[]]) => {
		//
		//
		//
		// 	let finalDeviceActionOnEventTimer: DeviceActionOnEventTimerType[] = [];
		// 	let currentDeviceActionOnEventTimerTrigger!: DeviceActionOnEventTimerType;
		// 	let currentDeviceActionOnEventTimerSlotEnd!: DeviceActionOnEventTimerType
		//
		//
		//
		// 	// tutti i trigger
		// 	eventTimer
		//
		// 		// ordinamento per trigger e a parita per id
		// 		.sort((et_a: EventTimer, et_b: EventTimer) => {
		//
		// 			const timeA = moment(et_a.trigger_time, 'HH:mm');
		// 			const timeB = moment(et_b.trigger_time, 'HH:mm');
		//
		// 			// 1. Ordine per time (più basso prima)
		// 			if (timeA.isBefore(timeB)) return -1;
		// 			if (timeA.isAfter(timeB)) return 1;
		//
		// 			// 2. A parità di time → id più alta prima
		// 			return et_a.id - et_b.id;
		//
		// 		})
		// 		.forEach((et: EventTimer, index: number) => {
		//
		// 			log(index);
		//
		// 			// per ogni trigger dell'eventTimer (et)
		//
		// 			// prendo tutte le righe di EventTimerAction (eta) che hanno eventTimer che fa il match con id di et
		// 			let etas: EventTimerAction[] =
		// 				eventsTimersAction
		// 					.filter((eta: EventTimerAction) => eta.event_timer === et.id)
		// 			;
		//
		// 			// prendo tutte le righe di deviceEventTimerAction (deta) che hanno action che fanno match con id di eta
		// 			let detas: DeviceEventTimerAction[] =
		// 				devicesEventsTimersActions
		// 					.filter((deta: DeviceEventTimerAction) => etas.map((eta: EventTimerAction) => eta.id).includes( deta.action ))
		// 			;
		//
		// 			// oggetto corrente che si aggiunge all'oggetto finale o lo mergia
		// 			currentDeviceActionOnEventTimerTrigger = {
		// 				id: (index*2) +1,
		// 				time: et.trigger_time,
		// 				timers: [et.timer],
		// 				devicesActions:
		// 					detas
		// 						.map((deta: DeviceEventTimerAction) => {
		// 							return ({
		// 								device: deta.device,
		// 								actions: [etas.find((eta: EventTimerAction) => eta.id === deta.action)?.payload_in]
		// 							});
		// 						})
		//
		// 						// ordinamento per device
		// 						.sort((da_a: {actions: string[]; device: number;}, da_b:  {actions: string[]; device: number;}) => (
		// 							da_a.device < da_b.device
		// 						) ? -1 : 1)
		//
		// 						// per ogni device (per questo eventTimer) controlla quanti eventTimerAcion ci sono associati
		// 						.map((da: {actions: string[]; device: number;}) => {
		//
		// 							let deviceActions: {actions: string[]; device: number;} = {
		// 								device: da.device,
		// 								actions:
		// 									detas
		// 										// per device corrente
		// 										.filter((deta: DeviceEventTimerAction) => deta.device === da.device)
		// 										// le actions
		// 										.map((deta: DeviceEventTimerAction) => deta.action)
		// 										.flatMap((deta: number) => {
		//
		// 											// tutte le action del device corrente al trigger_time corrente
		// 											return (
		// 												etas
		// 													.filter((eta: EventTimerAction) => eta.id === deta)
		// 													.filter((eta: EventTimerAction) => !!eta.payload_in)
		// 													.map((eta: EventTimerAction) => eta.payload_in)
		// 											);
		// 										})
		// 							};
		//
		//
		// 							return deviceActions;
		//
		// 						})
		//
		//
		// 						// eliminazione device duplicati
		// 						// merge delle actions
		// 						// priority
		// 						.map((da: {actions: string[]; device: number;}, daIndex: number, daList: {actions: string[]; device: number;}[]) => {
		//
		//
		// 							// a parita di device corrente (dest), raccoglie tutte le actions (sources)
		// 							// degli altri stessi device
		// 							// li ordina per type e per priority
		// 							// li mergia
		// 							// elimina i dati sorgenti
		//
		// 							let allDuplicateActionsPerCurrentDevice: string[] =
		// 								daList
		//
		// 									// tutti i devices dulicati
		// 									.filter((sda: {actions: string[]; device: number;}, allDaIndex: number) => (sda.device === da.device) && (allDaIndex !== daIndex))
		//
		// 									// tutte le actions
		// 									.flatMap((sda: {actions: string[]; device: number;}) => sda.actions)
		// 							;
		//
		// 							da.actions =
		// 								[
		// 									...da.actions,
		// 									...allDuplicateActionsPerCurrentDevice
		// 								]
		//
		// 									// ordinamento per tipo azione e priority
		// 									.sort((da_a: string, da_b: string) => {
		// 										if(da_a.split(':')[0].trim() < da_b.split(':')[0].trim()) {
		// 											return -1;
		// 										}
		// 										else {
		// 											if(da_a.split(':')[0].trim() > da_b.split(':')[0].trim()) {
		// 												return 1;
		// 											}
		// 											else {
		// 												return (parseInt(da_b.split(';')[1].trim()) - parseInt(da_a.split(';')[1].trim()))
		// 											}
		// 										}
		// 									})
		//
		// 							;
		//
		//
		// 							// eliminazione duplicati
		// 							daList
		//
		// 								// tutti i devices dulicati
		// 								.filter((sda: {actions: string[]; device: number;}, allDaIndex: number) => (sda.device === da.device) && (allDaIndex !== daIndex))
		//
		// 								// tutte le actions
		// 								.forEach((sda: {actions: string[]; device: number;}) => {
		// 									sda.device = -1;
		// 								})
		// 							;
		//
		//
		// 							return da;
		// 						})
		// 						.filter((da: {actions: string[]; device: number;}) => da.device !== -1)
		//
		//
		// 			};
		//
		//
		//
		// 			// merge actions
		// 			currentDeviceActionOnEventTimerTrigger
		// 				.devicesActions
		// 				.map((da: {actions: string[]; device: number;}) => {
		//
		// 					let actionTypeList_tmp: string[] = [];
		//
		// 					da.actions
		// 						.sort((originalAct_a: string, originalAct_b: string) => (
		// 							parseInt(originalAct_a.split(';')[1].trim()) - parseInt(originalAct_b.split(';')[1].trim())
		// 						))
		// 						.forEach((act: string) => {
		// 							if( !actionTypeList_tmp.includes( act.split(':')[0].trim() ) ) {
		// 								actionTypeList_tmp.push( act.split(':')[0].trim() );
		// 							}
		// 						})
		// 					;
		//
		// 					let originalActions: string[] = JSON.parse(JSON.stringify(da.actions));
		// 					da.actions = [];
		//
		// 					// orignal act le raggruppo per type e ne prendo solo una
		// 					actionTypeList_tmp
		// 						.forEach((actionType: string) => {
		//
		// 							da.actions
		// 								.push(
		// 									originalActions
		// 										.filter((originalAct: string) => actionType === originalAct.split(':')[0].trim())
		// 										.sort((originalAct_a: string, originalAct_b: string) => (
		// 											parseInt(originalAct_a.split(';')[1].trim()) - parseInt(originalAct_b.split(';')[1].trim())
		// 										))
		// 										.reduce((final: string, curr: string) => curr, '')
		// 								)
		// 							;
		//
		// 						})
		// 					;
		//
		// 					return da;
		// 				})
		// 			;
		//
		//
		// 			// =========================================================================================================
		//
		//
		// 			// oggetto corrente che si aggiunge all'oggetto finale o lo mergia
		// 			currentDeviceActionOnEventTimerSlotEnd = {
		// 				id: (index*2)+2,
		// 				time: et.slot_until,
		// 				timers: [et.timer],
		// 				devicesActions:
		// 					detas
		// 						.map((deta: DeviceEventTimerAction) => {
		// 							return ({
		// 								device: deta.device,
		// 								actions: [etas.find((eta: EventTimerAction) => eta.id === deta.action)?.payload_out]
		// 							});
		// 						})
		//
		// 						// ordinamento per device
		// 						.sort((da_a: {actions: string[]; device: number;}, da_b:  {actions: string[]; device: number;}) => (
		// 							da_a.device < da_b.device
		// 						) ? -1 : 1)
		//
		// 						// per ogni device (per questo eventTimer) controlla quanti eventTimerAcion ci sono associati
		// 						.map((da: {actions: string[]; device: number;}) => {
		//
		// 							let deviceActions: {actions: string[]; device: number;} = {
		// 								device: da.device,
		// 								actions:
		// 									detas
		// 										// per device corrente
		// 										.filter((deta: DeviceEventTimerAction) => deta.device === da.device)
		// 										// le actions
		// 										.map((deta: DeviceEventTimerAction) => deta.action)
		// 										.flatMap((deta: number) => {
		//
		// 											// log('[device='+ da.device +'] etas filtrato da id deta '+ deta +' = '+ etas.filter((eta: EventTimerAction) => eta.id === deta).filter((eta: EventTimerAction) => !!eta.payload_in).map((eta: EventTimerAction) => eta.payload_in).join(', '));
		// 											// log('');
		//
		// 											// tutte le action del device corrente al trigger_time corrente
		// 											return (
		// 												etas
		// 													.filter((eta: EventTimerAction) => eta.id === deta)
		// 													.filter((eta: EventTimerAction) => !!eta.payload_out)
		// 													.map((eta: EventTimerAction) => eta.payload_out)
		// 											);
		// 										})
		// 							};
		//
		//
		// 							return deviceActions;
		//
		// 						})
		//
		//
		// 						// eliminazione device duplicati
		// 						// merge delle actions
		// 						// priority
		// 						.map((da: {actions: string[]; device: number;}, daIndex: number, daList: {actions: string[]; device: number;}[]) => {
		//
		//
		// 							// a parita di device corrente (dest), raccoglie tutte le actions (sources)
		// 							// degli altri stessi device
		// 							// li ordina per type e per priority
		// 							// li mergia
		// 							// elimina i dati sorgenti
		//
		// 							let allDuplicateActionsPerCurrentDevice: string[] =
		// 								daList
		//
		// 									// tutti i devices dulicati
		// 									.filter((sda: {actions: string[]; device: number;}, allDaIndex: number) => (sda.device === da.device) && (allDaIndex !== daIndex))
		//
		// 									// tutte le actions
		// 									.flatMap((sda: {actions: string[]; device: number;}) => sda.actions)
		// 							;
		//
		// 							da.actions =
		// 								[
		// 									...da.actions,
		// 									...allDuplicateActionsPerCurrentDevice
		// 								]
		//
		// 									// ordinamento per tipo azione e priority
		// 									.sort((da_a: string, da_b: string) => {
		// 										if(da_a.split(':')[0].trim() < da_b.split(':')[0].trim()) {
		// 											return -1;
		// 										}
		// 										else {
		// 											if(da_a.split(':')[0].trim() > da_b.split(':')[0].trim()) {
		// 												return 1;
		// 											}
		// 											else {
		// 												return (parseInt(da_b.split(';')[1].trim()) - parseInt(da_a.split(';')[1].trim()))
		// 											}
		// 										}
		// 									})
		//
		// 							;
		//
		//
		// 							// eliminazione duplicati
		// 							daList
		//
		// 								// tutti i devices dulicati
		// 								.filter((sda: {actions: string[]; device: number;}, allDaIndex: number) => (sda.device === da.device) && (allDaIndex !== daIndex))
		//
		// 								// tutte le actions
		// 								.forEach((sda: {actions: string[]; device: number;}) => {
		// 									sda.device = -1;
		// 								})
		// 							;
		//
		//
		// 							return da;
		// 						})
		// 						.filter((da: {actions: string[]; device: number;}) => da.device !== -1)
		//
		//
		// 			};
		//
		//
		//
		// 			// merge actions
		// 			currentDeviceActionOnEventTimerSlotEnd
		// 				.devicesActions
		// 				.map((da: {actions: string[]; device: number;}) => {
		//
		// 					let actionTypeList_tmp: string[] = [];
		//
		// 					da.actions
		// 						.sort((originalAct_a: string, originalAct_b: string) => (
		// 							parseInt(originalAct_a.split(';')[1].trim()) - parseInt(originalAct_b.split(';')[1].trim())
		// 						))
		// 						.forEach((act: string) => {
		// 							if( !actionTypeList_tmp.includes( act.split(':')[0].trim() ) ) {
		// 								actionTypeList_tmp.push( act.split(':')[0].trim() );
		// 							}
		// 						})
		// 					;
		//
		// 					let originalActions: string[] = JSON.parse(JSON.stringify(da.actions));
		// 					da.actions = [];
		//
		// 					// orignal act le raggruppo per type e ne prendo solo una
		// 					actionTypeList_tmp
		// 						.forEach((actionType: string) => {
		//
		// 							da.actions
		// 								.push(
		// 									originalActions
		// 										.filter((originalAct: string) => actionType === originalAct.split(':')[0].trim())
		// 										.sort((originalAct_a: string, originalAct_b: string) => (
		// 											parseInt(originalAct_a.split(';')[1].trim()) - parseInt(originalAct_b.split(';')[1].trim())
		// 										))
		// 										.reduce((final: string, curr: string) => curr, '')
		// 								)
		// 							;
		//
		// 						})
		// 					;
		//
		// 					return da;
		// 				})
		// 			;
		//
		// 			finalDeviceActionOnEventTimer.push(currentDeviceActionOnEventTimerTrigger);
		// 			finalDeviceActionOnEventTimer.push(currentDeviceActionOnEventTimerSlotEnd);
		//
		// 		})
		// 	;
		//
		//
		// 	return Promise.resolve(finalDeviceActionOnEventTimer);
		//
		//
		// })
		
		
		.catch((e: any) => Promise.reject(e))
)



export const getTimers = (
	searchTimerParams: {
		idf?: number;
		idt?: number;
		pagesize: number;
		pagenumber: number;
		name?: string;
		is_holidays?: number;
		startat?: string;
		stopat?: string
	}
) => (
	readFromDbByFile( SEARCH_TIMERS_SQL, searchTimerParams )
)

export const setEnableTimer = ( id: number, enabled: number ): Promise<boolean> => {
	return operateToDbByFile( UPDATE_TIMER_SQL, {
		id,
		enabled,
		name: null,
		isHolidays: null,
		weeks: null,
		begin: null,
		finish: null,
		exclusions: null,
		note: null,
		payload: null
	})
}


export const eraseTimers = (idList: number[]): Promise<number> => (
	
	// prima associazioni e azioni, che si trovano passando dagli slot, poi slot e timer
	Promise.all([
			DELETE_TIMERS_DEVICES_SQL,
			DELETE_TIMERS_ACTIONS_SQL,
			DELETE_EVENTS_TIMERS_SQL,
			DELETE_TIMERS_SQL
		]
			.map((sqlFile: string) => loadQuery(sqlFile))
	)
		
		.then((queries: string[]) => operateTransactionToDb(
			queries.map((sql: string): DatabaseOperation => ({
				sql,
				params: {ids: JSON.stringify(idList)}
			}))
		))
		// l'ultimo risultato è la DELETE su timers
		.then((results: any[]) => results[results.length - 1].changes)
		.catch((e: any) => {
			log('errore in eraseTimers: transazione di cancellazione');
			log(e);
			return Promise.reject(e);
		})
);



// slot del timer: nessuna riga se il timer non esiste, slot NULL se non ne ha
export const getTimerSlots = (timer: number): Promise<{timer: number; slot: number | null}[]> => (
	readFromDbByFile(SEARCH_TIMER_SLOTS_SQL, {timer})
		.then((rows: {timer: number; slot: number | null}[]) => rows)
		.catch((e: any) => {
			log('errore in getTimerSlots: lettura di search-timer-slots.sql');
			log(e);
			return Promise.reject(e);
		})
);

// dispositivo da associare a un timer: categoria del tipo e chiavi dei canali di stato
export type TimerTargetDeviceType = {id: number; type: string | null; category: string | null; channelKeys: string[]};

// fra gli id indicati, i dispositivi presenti con tipo, categoria e canali di stato
export const getExistingDevices = (ids: number[]): Promise<TimerTargetDeviceType[]> => (
	readFromDbByFile(SEARCH_EXISTING_DEVICES_SQL, {ids: JSON.stringify(ids)})
		.then((rows: {id: number; type: string | null; category: string | null; channelKeysJson: string}[]) => (
			rows
				.map((row: {id: number; type: string | null; category: string | null; channelKeysJson: string}) => ({
					id: row.id,
					type: row.type,
					category: row.category,
					channelKeys: JSON.parse(''+ (row.channelKeysJson || '[]'))
				}))
		))
		.catch((e: any) => {
			log('errore in getExistingDevices: lettura di search-existing-devices.sql');
			log(e);
			return Promise.reject(e);
		})
);

export type TimerDeviceRowType = {device: number; mapping: string | null; payload_in: string | null; payload_out: string | null};

// scritture di azioni e dispositivi su tutti gli slot del timer: una riga di azioni per slot
// e per coppia (inizio, fine), condivisa dai dispositivi con le stesse azioni
const timerDevicesOperations = (
	timer: number,
	devices: TimerDeviceRowType[],
	insertActions: string,
	insertDevice: string
): DatabaseOperation[] => {
	const actionPairs: (string | null)[][] =
		Array.from(new Set(devices.map((d) => JSON.stringify([d.payload_in, d.payload_out]))))
			.map((pair: string) => JSON.parse(pair))
	;
	return [
		...actionPairs.map(([payload_in, payload_out]): DatabaseOperation => ({
			sql: insertActions,
			params: {timer, payload_in, payload_out}
		})),
		...devices.map((d): DatabaseOperation => ({
			sql: insertDevice,
			params: {timer, device: d.device, mapping: d.mapping, payload_in: d.payload_in, payload_out: d.payload_out}
		}))
	];
};

// sostituisce in una sola transazione i dispositivi del timer e le azioni dei suoi slot;
// restituisce quante righe dispositivo-azione sono state scritte
export const replaceTimerDevices = (
	timer: number,
	devices: TimerDeviceRowType[]
): Promise<number> => (
	Promise.all([
			DELETE_TIMERS_DEVICES_SQL,
			DELETE_TIMERS_ACTIONS_SQL,
			INSERT_TIMER_ACTIONS_SQL,
			INSERT_TIMER_DEVICE_SQL
		]
			.map((sqlFile: string) => loadQuery(sqlFile))
	)
		.then(([deleteDevices, deleteActions, insertActions, insertDevice]: string[]) => {
			const ids: string = JSON.stringify([timer]);
			return operateTransactionToDb([
				{sql: deleteDevices, params: {ids}},
				{sql: deleteActions, params: {ids}},
				...timerDevicesOperations(timer, devices, insertActions, insertDevice)
			]);
		})
		// le ultime operazioni sono gli INSERT dei dispositivi
		.then((results: any[]) => (
			results
				.slice(results.length - devices.length)
				.reduce((total: number, result: any) => total + result.changes, 0)
		))
		.catch((e: any) => {
			log('errore in replaceTimerDevices: transazione delle associazioni');
			log(e);
			return Promise.reject(e);
		})
);


// righe dei timer abilitati per costruire l'agenda del giorno
export const getTimerAgendaRows = (): Promise<TimerAgendaRowType[]> => (
	readFromDbByFile(SEARCH_TIMER_AGENDA_SQL, {})
		.then((rows: TimerAgendaRowType[]) => rows)
		.catch((e: any) => {
			log('errore in getTimerAgendaRows: lettura di search-timer-agenda.sql');
			log(e);
			return Promise.reject(e);
		})
);


// dispositivi associati al timer, una volta sola anche se l'associazione è ripetuta su più slot
export const getTimerDevices = (timer: number): Promise<TimerDeviceRowType[]> => (
	readFromDbByFile(SEARCH_TIMER_DEVICES_SQL, {timer})
		.then((rows: TimerDeviceRowType[]) => rows)
		.catch((e: any) => {
			log('errore in getTimerDevices: lettura di search-timer-devices.sql');
			log(e);
			return Promise.reject(e);
		})
);

// aggiorna il timer e ne sostituisce gli slot in una sola transazione;
// le associazioni dei dispositivi lette prima si riscrivono sui nuovi slot
export const updateTimerWithSlots = (
	timer: TimerEntity,
	eventsTimer: EventTimerType[],
	devices: TimerDeviceRowType[]
): Promise<EventTimerType[]> => (
	Promise.all([
			UPDATE_TIMER_SQL,
			DELETE_TIMERS_DEVICES_SQL,
			DELETE_TIMERS_ACTIONS_SQL,
			DELETE_EVENTS_TIMERS_SQL,
			INSERT_EVENT_TIMER_SQL,
			INSERT_TIMER_ACTIONS_SQL,
			INSERT_TIMER_DEVICE_SQL
		]
			.map((sqlFile: string) => loadQuery(sqlFile))
	)
		.then(([updateTimer, deleteDevices, deleteActions, deleteSlots, insertSlot, insertActions, insertDevice]: string[]) => {
			const ids: string = JSON.stringify([timer.id]);
			return operateTransactionToDb([
				{
					sql: updateTimer,
					params: {
						id: timer.id,
						name: timer.name,
						// l'abilitazione resta a toggle-timer, la nota non arriva dalla PWA
						enabled: null,
						isHolidays: timer.is_holidays,
						weeks: timer.weeks,
						begin: timer.begin,
						finish: timer.finish,
						exclusions: timer.exclusions,
						note: null,
						payload: timer.payload
					}
				},
				{sql: deleteDevices, params: {ids}},
				{sql: deleteActions, params: {ids}},
				{sql: deleteSlots, params: {ids}},
				...eventsTimer.map((eventTimer: EventTimerType): DatabaseOperation => ({
					sql: insertSlot,
					params: {timer: timer.id, trigger_time: eventTimer.trigger_time, slot_until: eventTimer.slot_until}
				})),
				...timerDevicesOperations(timer.id, devices, insertActions, insertDevice)
			]);
		})
		.then(() => eventsTimer.map((eventTimer: EventTimerType) => ({...eventTimer, timer: timer.id})))
		.catch((e: any) => {
			log('errore in updateTimerWithSlots: transazione di modifica del timer');
			log(e);
			return Promise.reject(e);
		})
);
