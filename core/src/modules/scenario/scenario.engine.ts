/* Motore degli scenari ===================================================================================================

Regole di Vito del 27/10:
- evento: `eventValueAt` è il valore esatto; `eventValueFrom` e `eventValueUpTo` insieme sono un intervallo, solo
  `eventValueFrom` un valore sopra la soglia, solo `eventValueUpTo` un valore sotto la soglia, estremi sempre esclusi.
  I valori sono testi, convertiti quando serve; un evento senza valori è vero a ogni messaggio del suo canale;
- con soglie e valore esatto insieme valgono le soglie (Vito, 03/11);
- canale `BOOLEAN` (Vito, 03/11): conta solo `eventValueAt`, confrontato come booleano (true/false, 1/0,
  valorizzato/non valorizzato: il canale null vale falso); le soglie non contano;
- uno scenario scatta a ogni messaggio che aggiorna il canale di un suo evento, se in quel momento sono veri tutti i
  suoi eventi (quelli sugli altri canali con i valori in cache);
- uno scenario immediato (`isImmediate`) lancia le azioni a ogni abilitazione e non tiene conto degli eventi;
- uscita (Vito, 03/11 e 04/11): all'ingresso lo scenario salva in memoria il valore di prima dei canali che cambia.
  Quando un messaggio su un canale di un suo evento lo rende falso, o quando viene disabilitato (immediati compresi), i
  canali che hanno ancora il valore messo dallo scenario tornano a quello di prima, in ordine inverso (un booleano con
  `POWER:ON/OFF`, un numero con `SET:n`). Eliminare uno scenario non ripristina nulla; dopo un riavvio del Core lo
  stato di prima è perso;
- dimmer (Vito, 05/11): `SET:n` sulla luminosità accende anche l'uscita (`SET:0` la spegne), quindi si salva e si
  ripristina anche l'uscita. Un dimmer spento a 100 e acceso a 16 all'uscita torna a 100 e poi si spegne: per un attimo
  è acceso al 100%, accettato da Vito per non aggiungere comandi. Lo stesso se è stato spento a mano durante lo
  scenario: la luminosità torna a quella di prima e subito dopo il dimmer si rispegne;
- azioni con ritardo o durata (Vito, 05/11): `POWER:ON;delay=30;duration=60`, eseguite da `scheduleAction`. Partono
  solo all'ingresso, sempre (senza il controllo del valore atteso), e restano fuori dallo stato di prima: l'uscita, la
  disabilitazione e l'eliminazione non le annullano e non le ripristinano;
- orario e giorni (Vito, 19/11), anche per gli immediati: uno scenario vale nei giorni di `weekDays`, nei festivi solo
  con `isHolidays`, da `beginTime` compreso a `endTime` escluso ('24:00' è la fine della giornata). Fuori orario un
  messaggio non lo fa entrare e un immediato abilitato non parte. Un tick all'inizio di ogni minuto, come quello dei
  timer, fa uscire gli scenari entrati che sono fuori orario e, al minuto di `beginTime`, fa entrare quelli abilitati:
  gli immediati sempre, gli altri se tutti gli eventi sono già veri con i valori della cache. Un evento senza valori
  (vero a ogni messaggio del canale) senza un messaggio non è vero, quindi dal tick quello scenario non entra.

I messaggi arrivano da `applyDeviceQueueMessage` (code Shelly, Tuya e Solis) e da `watchMatterDevice`, dopo
l'aggiornamento della cache; le azioni passano da `act` con la causa dello scenario, come quelle dei timer da
`executeAgendaMinute`.
*/

import {DeviceType} from "../device/device.model";
import {getDeviceFromCache} from "../device/device.cache";
import {act, scheduleAction} from "../device/device.service";
import {expectedActionValue} from "../device/device.storical";
import {executePromiseSequence} from "../../utils/promise-utils";
import {
	ScenarioChannelStateType,
	ScenarioDeviceAction, ScenarioRestoreActionType, ScenarioSearchParamsRequestType, ScenarioTriggerType, ScenarioType
} from "./scenario.models";
import {getScenarios} from "./scenario.service";
import {hhmmToMinute, isTimerActiveOn, nowInHouse, TICK_MARGIN_MILLISECONDS} from "../timer/timer.scheduler";
import {weekDaysToWeeks} from "../timer/timer.service";
import {log} from "../../utils/utils";

// tutti gli scenari, senza filtri né paginazione: servono anche i disabilitati, per riconoscere un'abilitazione
const ALL_SCENARIOS: ScenarioSearchParamsRequestType = {};

// scenari letti dal database; null finché il motore non li ha caricati, e allora i messaggi non lanciano nulla
let loadedScenarios: ScenarioType[] | null = null;

// scenari con le azioni in corso: un nuovo messaggio non li rilancia finché non hanno finito
const runningScenarioIDs: Set<number> = new Set();

// scenari entrati, con lo stato di prima dei canali che hanno cambiato; si svuota all'uscita e al riavvio del Core
export const activeScenarios: Map<number, ScenarioChannelStateType[]> = new Map();


// testi che su un canale BOOLEAN valgono falso, oltre a false e al canale non valorizzato
const FALSE_EVENT_VALUES: string[] = ['', '0', 'false', 'off'];


// valore corrente del canale del dispositivo, null se il dispositivo non ha quel canale
export const channelValue = (device: DeviceType, channelKey: string): unknown => {
	
	let index: number = (device.channel || []).indexOf(channelKey);
	
	if( index === -1 ) {
		return null;
	}
	
	return device.status?.[index] ?? null;
};

// testo di un evento o valore di un canale → numero; null se non è un numero
const parseEventNumber = (value: unknown): number | null => {
	
	if( typeof value === 'number' ) {
		return Number.isFinite(value) ? value : null;
	}
	
	let number: number = parseFloat(''+ value);
	
	return Number.isFinite(number) ? number : null;
};

// testo di un evento o valore di un canale BOOLEAN → booleano: falso con false, null e i testi di FALSE_EVENT_VALUES,
// vero con ogni altro valore
const parseEventBoolean = (value: unknown): boolean => {

	if( value === null || value === undefined ) {
		return false;
	}

	if( typeof value === 'boolean' ) {
		return value;
	}

	let text: string = (''+ value).trim().toLowerCase();

	return !FALSE_EVENT_VALUES.includes(text);
};

// valore esatto: il testo dell'evento si converte nel tipo del valore del canale (booleano, numero o testo)
const isExactEventValue = (eventValue: string, value: unknown): boolean => {
	
	let text: string = eventValue.trim().toLowerCase();
	
	if( typeof value === 'boolean' ) {
		if( text === 'true' || text === '1' ) {
			return value;
		}
		if( text === 'false' || text === '0' ) {
			return !value;
		}
		return false;
	}
	
	if( typeof value === 'number' ) {
		return parseEventNumber(eventValue) === value;
	}
	
	return eventValue.trim() === ''+ value;
};

// soglie dell'evento, estremi esclusi: solo from sopra, solo upTo sotto, tutti e due dentro l'intervallo.
// Una soglia che non è un numero, o un valore del canale che non è un numero, non fanno scattare l'evento
const isEventValueInRange = (trigger: ScenarioTriggerType, value: unknown): boolean => {
	
	let number: number | null = parseEventNumber(value);
	let from: number | null = trigger.eventValueFrom === null ? null : parseEventNumber(trigger.eventValueFrom);
	let upTo: number | null = trigger.eventValueUpTo === null ? null : parseEventNumber(trigger.eventValueUpTo);
	
	if( number === null ) {
		return false;
	}
	
	if( trigger.eventValueFrom !== null && (from === null || number <= from) ) {
		return false;
	}
	
	if( trigger.eventValueUpTo !== null && (upTo === null || number >= upTo) ) {
		return false;
	}
	
	return true;
};

// l'evento è vero per il valore del canale. Canale BOOLEAN: conta solo at, con il confronto booleano, e il canale
// non valorizzato vale falso; negli altri canali le soglie (from, upTo) vengono prima del valore esatto (at)
export const isScenarioTriggerSatisfied = (trigger: ScenarioTriggerType, value: unknown): boolean => {

	// log('controllo se il trigger viene soddisfatto');
	// log(`trigger ${trigger.device.name} > ${trigger.channel.name}(${trigger.unit}), ${ trigger.eventValueAt } = ${value}`);


	if( trigger.valueType === 'BOOLEAN' ) {

		// evento senza valore: vero a ogni messaggio del canale
		if( trigger.eventValueAt === null ) {
			return true;
		}

		return parseEventBoolean(trigger.eventValueAt) === parseEventBoolean(value);
	}

	if( value === null || value === undefined ) {
		return false;
	}

	// soglie: se c'è anche at, non conta
	if( trigger.eventValueFrom !== null || trigger.eventValueUpTo !== null ) {
		return isEventValueInRange(trigger, value);
	}

	if( trigger.eventValueAt !== null ) {
		return isExactEventValue(trigger.eventValueAt, value);
	}

	// evento senza valori: vero a ogni messaggio del canale
	return true;
};

// canali aggiornati dal messaggio: quelli con un lastTime diverso da prima
const updatedChannelKeys = (previous: DeviceType, device: DeviceType): string[] => (
	(device.channel || [])
		.filter((channelKey: string, index: number) => {
			
			let previousIndex: number = (previous.channel || []).indexOf(channelKey);
			let previousLastTime: number | string | null = previousIndex === -1 ? null : previous.lastTime?.[previousIndex] ?? null;
			
			return (device.lastTime?.[index] ?? null) !== previousLastTime;
		})
);

// valore corrente del canale dell'evento: dal dispositivo appena aggiornato o, per gli altri, dalla cache; con device
// null (tick degli scenari) tutti dalla cache.
// trigger.device è il DeviceType letto al caricamento degli scenari: serve solo il suo id, lo stato è vecchio
const triggerChannelValue = (trigger: ScenarioTriggerType, device: DeviceType | null): unknown => {
	
	let triggerDeviceID: string = ''+ trigger.device?.id;
	
	let triggerDevice: DeviceType | null =
		(!!device && triggerDeviceID === ''+ device.id)
			? device
			: getDeviceFromCache(triggerDeviceID)
	;
	
	if( !triggerDevice ) {
		return null;
	}
	
	return channelValue(triggerDevice, trigger.channel.name);
};

// lo scenario ha un evento su un canale che il messaggio del dispositivo ha aggiornato
const hasUpdatedTrigger = (scenario: ScenarioType, deviceID: string, channelKeys: string[]): boolean => (
	scenario.triggers
		.some((trigger: ScenarioTriggerType) => (''+ trigger.device?.id) === deviceID && channelKeys.includes(trigger.channel.name))
);

// tutti gli eventi dello scenario sono veri, con i valori del dispositivo appena aggiornato e, per gli altri, della cache
// (con device null tutti della cache)
const isScenarioSatisfied = (scenario: ScenarioType, device: DeviceType | null): boolean => (
	scenario.triggers
		.every((trigger: ScenarioTriggerType) => isScenarioTriggerSatisfied(trigger, triggerChannelValue(trigger, device)))
);

// scenari da lanciare per l'aggiornamento del dispositivo: abilitati e non immediati, con un evento su un canale
// aggiornato dal messaggio e tutti gli eventi veri
export const findTriggeredScenarios = (scenarios: ScenarioType[], previous: DeviceType, device: DeviceType): ScenarioType[] => {
	
	let deviceID: string = ''+ device.id;
	let channelKeys: string[] = updatedChannelKeys(previous, device);
	
	if( channelKeys.length === 0 ) {
		return [];
	}
	
	
	// log('controllo di findTriggeredScenarios');
	// log((
	// 	scenarios
	// 		.filter((scenario: ScenarioType) => scenario.enabled && !scenario.isImmediate)
	// 		.filter((scenario: ScenarioType) => (
	// 			scenario.triggers
	// 				.some((trigger: ScenarioTriggerType) => (parseInt(''+ trigger.device?.id) === parseInt(deviceID)) && channelKeys.includes(trigger.channel.name))
	// 		))
	// 		.filter((scenario: ScenarioType) => (
	// 			scenario.triggers
	// 				.every((trigger: ScenarioTriggerType) => isScenarioTriggerSatisfied(trigger, triggerChannelValue(trigger, device)))
	// 		))
	// ));
	
	// scenarios
	// 	.filter((scenario: ScenarioType) => scenario.enabled && !scenario.isImmediate)
	// 	.forEach((scenario: ScenarioType) => {
	// 		log(`scenario ${scenario.id}`);
	// 		scenario.triggers
	// 			.forEach((trigger: ScenarioTriggerType) => {
	// 				log(`trigger ${trigger.device.name} ${trigger.channel.name}, ${trigger.device.id} === ${deviceID}`, channelKeys);
	// 			})
	// 		;
	// 		scenario.actions
	// 			.forEach((action: ScenarioDeviceAction) => {
	// 				log(`action ${action.device.name} ${action.channel.name}`);
	// 			})
	// 		;
	// 	})
	
	
	return (
		scenarios
			.filter((scenario: ScenarioType) => scenario.enabled && !scenario.isImmediate)
			.filter((scenario: ScenarioType) => hasUpdatedTrigger(scenario, deviceID, channelKeys))
			.filter((scenario: ScenarioType) => isScenarioSatisfied(scenario, device))
	);
};

// scenari entrati (activeIDs) che il messaggio rende falsi: abilitati e non immediati, con un evento su un canale
// aggiornato dal messaggio e almeno un evento falso. Gli immediati escono solo alla disabilitazione
export const findExitedScenarios = (scenarios: ScenarioType[], activeIDs: number[], previous: DeviceType, device: DeviceType): ScenarioType[] => {
	
	let deviceID: string = ''+ device.id;
	let channelKeys: string[] = updatedChannelKeys(previous, device);
	
	if( channelKeys.length === 0 ) {
		return [];
	}
	
	return (
		scenarios
			.filter((scenario: ScenarioType) => scenario.enabled && !scenario.isImmediate)
			.filter((scenario: ScenarioType) => activeIDs.includes(scenario.id))
			.filter((scenario: ScenarioType) => hasUpdatedTrigger(scenario, deviceID, channelKeys))
			.filter((scenario: ScenarioType) => !isScenarioSatisfied(scenario, device))
	);
};

// azioni che cambiano qualcosa: si salta quella il cui canale ha già il valore atteso (POWER:ON su un'uscita accesa),
// perché con un evento vero a ogni messaggio lo stesso comando partirebbe di continuo. Il valore si legge dalla cache:
// action.device è il DeviceType letto al caricamento degli scenari
export const pendingScenarioActions = (scenario: ScenarioType): ScenarioDeviceAction[] => (
	scenario.actions
		// quelle con ritardo o durata (POWER:ON;delay=30) partono solo all'ingresso, in runScenarioActions
		.filter((action: ScenarioDeviceAction) => !action.action.includes(';'))
		.filter((action: ScenarioDeviceAction) => {
			
			let expectedValue: string | null = expectedActionValue(action.action);
			let device: DeviceType | null = getDeviceFromCache(''+ action.device?.id);
			
			if( expectedValue === null || !device ) {
				return true;
			}

			// SET:n sulla luminosità accende anche il dimmer: da spento serve anche se la luminosità è già n (Vito, 05/11)
			let isDimmerOff: boolean = action.channel.name === 'brightness' && channelValue(device, 'output') === false;

			if( isDimmerOff && expectedValue !== '0' ) {
				return true;
			}

			return JSON.stringify(channelValue(device, action.channel.name)) !== expectedValue;
		})
);

// aggiunge lo stato di prima dei canali che le azioni stanno per cambiare; un canale già salvato non si sovrascrive,
// così all'uscita torna il valore di prima del primo ingresso
export const scenarioChannelStates = (states: ScenarioChannelStateType[], actions: ScenarioDeviceAction[]): ScenarioChannelStateType[] => {

	let newStates: ScenarioChannelStateType[] = [...states];

	actions
		.forEach((action: ScenarioDeviceAction) => {

			let deviceID: string = ''+ action.device.id;
			let device: DeviceType | null = getDeviceFromCache(deviceID);
			let set: string | null = expectedActionValue(action.action);
			let actionStates: ScenarioChannelStateType[] = [];

			// SET:n sulla luminosità accende l'uscita del dimmer, SET:0 la spegne (Vito, 05/11). Se l'uscita cambia, il suo
			// stato si salva prima di quello della luminosità: all'uscita dallo scenario, in ordine inverso, torna prima la
			// luminosità e poi lo spegnimento
			if( !!device && action.channel.name === 'brightness' && set !== null ) {

				let outputSet: string = ''+ (set !== '0');

				if( JSON.stringify(channelValue(device, 'output')) !== outputSet ) {
					actionStates.push({
						deviceID: deviceID,
						channel: 'output',
						before: channelValue(device, 'output'),
						set: outputSet
					});
				}
			}

			actionStates.push({
				deviceID: deviceID,
				channel: action.channel.name,
				before: !!device ? channelValue(device, action.channel.name) : null,
				set: set
			});

			actionStates
				.filter((actionState: ScenarioChannelStateType) => (
					!newStates
						.some((state: ScenarioChannelStateType) => state.deviceID === actionState.deviceID && state.channel === actionState.channel)
				))
				.forEach((actionState: ScenarioChannelStateType) => newStates.push(actionState))
			;
		})
	;

	return newStates;
};

// stato di prima di un canale → comando di act: un booleano con POWER:ON/OFF, un numero con SET:n arrotondato. Gli
// altri valori (null, testo) non hanno un comando e non si ripristinano
const restoreCommand = (value: unknown): string | null => {
	
	if( typeof value === 'boolean' ) {
		return value ? 'POWER:ON' : 'POWER:OFF';
	}
	
	if( typeof value === 'number' && Number.isFinite(value) ) {
		return 'SET:'+ Math.round(value);
	}
	
	return null;
};

// comandi che riportano i canali allo stato di prima, in ordine inverso rispetto all'ingresso (per un dimmer prima la
// luminosità, poi lo spegnimento). Si ripristina solo il canale che ha ancora il valore messo dallo scenario: se l'hanno
// cambiato un utente, un timer o l'impulso di una tapparella, non si tocca
export const scenarioRestoreActions = (states: ScenarioChannelStateType[]): ScenarioRestoreActionType[] => {
	
	let restoreActions: ScenarioRestoreActionType[] = [];
	
	[...states]
		.reverse()
		.forEach((state: ScenarioChannelStateType) => {
			
			let device: DeviceType | null = getDeviceFromCache(state.deviceID);
			let command: string | null = restoreCommand(state.before);
			
			// azione senza valore atteso (per esempio MODE:COOL) o valore di prima senza comando
			if( state.set === null || command === null ) {
				return;
			}
			
			if( !device ) {
				return;
			}
			
			// il canale non ha più il valore messo dallo scenario
			if( JSON.stringify(channelValue(device, state.channel)) !== state.set ) {
				return;
			}
			
			restoreActions.push({
				deviceID: state.deviceID,
				channel: state.channel,
				action: command
			});

			// SET:n sulla luminosità riaccende il dimmer: se durante lo scenario è stato spento a mano, subito dopo si
			// rispegne (Vito, 05/11)
			if( state.channel === 'brightness' && command !== 'SET:0' && channelValue(device, 'output') === false ) {
				restoreActions.push({
					deviceID: state.deviceID,
					channel: 'output',
					action: 'POWER:OFF'
				});
			}
		})
	;

	return restoreActions;
};

// lancia in ordine le azioni dello scenario, con la sua causa per lo storico; un'azione fallita non ferma le altre
const runScenarioActions = (scenario: ScenarioType, reason: string): void => {
	
	
	log(`runScenarioActions ${ scenario.id } ${ scenario.name }`, reason );
	// log(runningScenarioIDs);
	
	if( runningScenarioIDs.has(scenario.id) ) {
		return;
	}
	
	// ingresso: lo scenario non era ancora entrato
	let isEntry: boolean = !activeScenarios.has(scenario.id);
	let actions: ScenarioDeviceAction[] = pendingScenarioActions(scenario);
	
	log('scenario action');
	log(actions);
	
	// lo scenario è entrato: lo stato di prima si salva prima dei comandi
	activeScenarios.set(scenario.id, scenarioChannelStates(activeScenarios.get(scenario.id) || [], actions));
	
	// azioni con ritardo o durata: solo all'ingresso e fuori dallo stato di prima, così l'uscita non le tocca
	if( isEntry ) {
		scenario.actions
			.filter((action: ScenarioDeviceAction) => action.action.includes(';'))
			.forEach((action: ScenarioDeviceAction) => actions.push(action))
		;
	}
	
	if( actions.length === 0 ) {
		return;
	}
	
	log(`scenario ${scenario.id} «${scenario.name}» per ${reason}: azioni ${ actions.map((action: ScenarioDeviceAction) => action.device?.id +':'+ action.channel.name +' '+ action.action).join(', ') }`);
	runningScenarioIDs.add(scenario.id);
	
	executePromiseSequence(
		actions
			.map((action: ScenarioDeviceAction) => () => scheduleAction(action.device.id, action.channel.name, action.action, {timer: null, scenario: scenario.id}))
	)
		.then((results: PromiseSettledResult<unknown>[]) => {
			
			runningScenarioIDs.delete(scenario.id);
			
			results
				.forEach((result: PromiseSettledResult<unknown>, index: number) => {
					if( result.status === 'rejected' ) {
						log(`errore in runScenarioActions: scenario ${scenario.id}, azione ${actions[index].device?.id}:${actions[index].channel.name} ${actions[index].action}`);
						log(result.reason);
					}
				})
			;
		})
		.catch((e: any) => {
			runningScenarioIDs.delete(scenario.id);
			log(`errore in runScenarioActions: sequenza delle azioni dello scenario ${scenario.id}`);
			log(e);
		})
	;
};

// uscita dallo scenario: riporta allo stato di prima i canali che ha cambiato, con la sua causa per lo storico, e lo
// toglie dagli scenari entrati. Con le azioni dello scenario in corso non fa nulla: l'uscita si ripete al messaggio dopo
const restoreScenarioState = (scenarioID: number, reason: string): void => {
	
	if( runningScenarioIDs.has(scenarioID) ) {
		return;
	}
	
	let restoreActions: ScenarioRestoreActionType[] = scenarioRestoreActions(activeScenarios.get(scenarioID) || []);
	activeScenarios.delete(scenarioID);
	
	if( restoreActions.length === 0 ) {
		return;
	}
	
	log(`scenario ${scenarioID} per ${reason}: ripristino ${ restoreActions.map((action: ScenarioRestoreActionType) => action.deviceID +':'+ action.channel +' '+ action.action).join(', ') }`);
	runningScenarioIDs.add(scenarioID);
	
	executePromiseSequence(
		restoreActions
			.map((action: ScenarioRestoreActionType) => () => act(action.deviceID, action.channel, action.action, {timer: null, scenario: scenarioID}))
	)
		.then((results: PromiseSettledResult<unknown>[]) => {
			
			runningScenarioIDs.delete(scenarioID);
			
			results
				.forEach((result: PromiseSettledResult<unknown>, index: number) => {
					if( result.status === 'rejected' ) {
						log(`errore in restoreScenarioState: scenario ${scenarioID}, ripristino ${restoreActions[index].deviceID}:${restoreActions[index].channel} ${restoreActions[index].action}`);
						log(result.reason);
					}
				})
			;
		})
		.catch((e: any) => {
			runningScenarioIDs.delete(scenarioID);
			log(`errore in restoreScenarioState: sequenza dei ripristini dello scenario ${scenarioID}`);
			log(e);
		})
	;
};

// lo scenario vale adesso (Vito, 19/11): giorno della settimana attivo, festivo solo con isHolidays, minuto da beginTime
// compreso a endTime escluso. Giorni e festivi con la regola dei timer, senza validità e senza date escluse
export const isScenarioInTime = (scenario: ScenarioType, now: {date: string; minute: number}): boolean => {
	
	let isActiveDay: boolean = isTimerActiveOn(
		{
			weeks: weekDaysToWeeks(scenario.weekDays),
			begin: null,
			finish: null,
			exclusions: null,
			is_holidays: !!scenario.isHolidays ? 1 : 0
		},
		now.date
	);
	// l'orario è un testo libero della PWA: con l'ora a una cifra ('6:00') hhmmToMinute leggerebbe 60 ore e lo scenario
	// varrebbe sempre, quindi prima si completa con lo zero davanti ('06:00')
	let beginMinute: number = hhmmToMinute((''+ scenario.beginTime).padStart(5, '0').replace(':', ''));
	let endMinute: number = hhmmToMinute((''+ scenario.endTime).padStart(5, '0').replace(':', ''));
	
	if( !isActiveDay ) {
		return false;
	}
	
	if( now.minute < beginMinute ) {
		return false;
	}
	
	return now.minute < endMinute;
};

// punto di aggancio di code e Matter, dopo l'aggiornamento della cache: prima le uscite degli scenari che il messaggio
// rende falsi, poi gli scenari che fa scattare
export const runScenariosOnDeviceUpdate = (previous: DeviceType, device: DeviceType): void => {
	
	
	// log(`controllo di loadedScenarios device=${device.id} previous=${previous.status} current=${device.status}`);
	// log(loadedScenarios);
	
	if( loadedScenarios === null ) {
		return;
	}
	
	findExitedScenarios(loadedScenarios, Array.from(activeScenarios.keys()), previous, device)
		.forEach((scenario: ScenarioType) => restoreScenarioState(scenario.id, `uscita per il dispositivo ${device.id}`))
	;
	
	findTriggeredScenarios(loadedScenarios, previous, device)
		// solo nel loro orario e nei loro giorni (Vito, 19/11)
		.filter((scenario: ScenarioType) => isScenarioInTime(scenario, nowInHouse()))
		.forEach((scenario: ScenarioType) => runScenarioActions(scenario, `evento del dispositivo ${device.id}`))
	;
};

// scenari abilitati prima della modifica e ancora presenti ma disabilitati: tornano allo stato di prima (Vito, 03/11)
export const disabledScenarioIDs = (before: ScenarioType[], after: ScenarioType[]): number[] => (
	before
		.filter((scenario: ScenarioType) => scenario.enabled)
		.map((scenario: ScenarioType) => scenario.id)
		.filter((scenarioID: number) => after.some((scenario: ScenarioType) => scenario.id === scenarioID && !scenario.enabled))
);

// scenari entrati che la modifica ha eliminato: lo stato di prima si scarta senza comandi (Vito, 04/11)
export const deletedScenarioIDs = (activeIDs: number[], after: ScenarioType[]): number[] => (
	activeIDs
		.filter((scenarioID: number) => !after.some((scenario: ScenarioType) => scenario.id === scenarioID))
);

// rilegge gli scenari dopo una modifica: riporta allo stato di prima quelli disabilitati, scarta lo stato di prima di
// quelli eliminati e lancia le azioni di quelli immediati appena abilitati (nuovi già abilitati o passati da
// disabilitati ad abilitati). Al primo caricamento (avvio del Core) non si lancia nulla
export const reloadScenarios = (): Promise<void> => (
	getScenarios(ALL_SCENARIOS)
		.then((scenarios: ScenarioType[]) => {
			
			let previousScenarios: ScenarioType[] | null = loadedScenarios;
			loadedScenarios = scenarios;
			
			if( previousScenarios === null ) {
				return;
			}
			
			// disabilitati, immediati compresi: tornano allo stato di prima
			disabledScenarioIDs(previousScenarios, scenarios)
				.forEach((scenarioID: number) => restoreScenarioState(scenarioID, 'disabilitazione'))
			;
			
			// eliminati: lo stato di prima si scarta senza comandi
			deletedScenarioIDs(Array.from(activeScenarios.keys()), scenarios)
				.forEach((scenarioID: number) => activeScenarios.delete(scenarioID))
			;
			
			let enabledBeforeIDs: number[] =
				previousScenarios
					.filter((scenario: ScenarioType) => scenario.enabled)
					.map((scenario: ScenarioType) => scenario.id)
			;
			
			scenarios
				.filter((scenario: ScenarioType) => scenario.isImmediate && scenario.enabled)
				.filter((scenario: ScenarioType) => !enabledBeforeIDs.includes(scenario.id))
				// solo nel loro orario e nei loro giorni; fuori orario li fa entrare il tick a beginTime (Vito, 19/11)
				.filter((scenario: ScenarioType) => isScenarioInTime(scenario, nowInHouse()))
				.forEach((scenario: ScenarioType) => runScenarioActions(scenario, 'abilitazione'))
			;
		})
		.catch((e: any) => {
			log('errore in reloadScenarios: lettura degli scenari');
			log(e);
			return Promise.reject(e);
		})
);

// tick degli scenari all'inizio di ogni minuto, come quello dei timer (Vito, 19/11): fa uscire gli scenari entrati
// fuori orario e, al minuto di beginTime, fa entrare quelli abilitati; poi programma il tick successivo
const scheduleScenarioTick = (): void => {
	
	let delay: number = 60000 - (Date.now() % 60000) + TICK_MARGIN_MILLISECONDS;
	
	setTimeout(() => {
		Promise.resolve()
			.then(() => {
				
				let now: {date: string; minute: number} = nowInHouse();
				let scenarios: ScenarioType[] = loadedScenarios || [];
				
				// uscita: scenari entrati fuori dal loro orario o dai loro giorni, immediati compresi
				scenarios
					.filter((scenario: ScenarioType) => activeScenarios.has(scenario.id))
					.filter((scenario: ScenarioType) => !isScenarioInTime(scenario, now))
					.forEach((scenario: ScenarioType) => restoreScenarioState(scenario.id, 'fine dell\'orario'))
				;
				
				// ingresso al minuto di beginTime: abilitati, non ancora entrati e nel loro giorno
				scenarios
					.filter((scenario: ScenarioType) => scenario.enabled && !activeScenarios.has(scenario.id))
					.filter((scenario: ScenarioType) => hhmmToMinute((''+ scenario.beginTime).padStart(5, '0').replace(':', '')) === now.minute)
					.filter((scenario: ScenarioType) => isScenarioInTime(scenario, now))
					.filter((scenario: ScenarioType) => {
						
						// immediati: entrano senza eventi
						if( scenario.isImmediate ) {
							return true;
						}
						
						// un evento senza valori è vero solo a un messaggio del suo canale: dal tick lo scenario non entra
						let hasEventWithoutValues: boolean =
							scenario.triggers
								.some((trigger: ScenarioTriggerType) => (
									[trigger.eventValueAt, trigger.eventValueFrom, trigger.eventValueUpTo]
										.every((value: string | null) => value === null)
								))
						;
						
						if( hasEventWithoutValues ) {
							return false;
						}
						
						// tutti gli eventi veri con i valori della cache
						return isScenarioSatisfied(scenario, null);
					})
					.forEach((scenario: ScenarioType) => runScenarioActions(scenario, 'inizio dell\'orario'))
				;
			})
			.then(() => scheduleScenarioTick())
			.catch((e: any) => {
				log('errore in scheduleScenarioTick: uscite e ingressi del minuto');
				log(e);
				scheduleScenarioTick();
			})
		;
	}, delay).unref();
};

// avvio del motore: carica gli scenari senza lanciare quelli immediati e avvia il tick di orario e giorni
export const startScenarioEngine = (): Promise<void> => (
	reloadScenarios()
		.then(() => {
			log(`motore degli scenari avviato: ${ (loadedScenarios || []).length } scenari`);
			scheduleScenarioTick();
		})
		.catch((e: any) => {
			log('errore in startScenarioEngine');
			log(e);
			return Promise.reject(e);
		})
);


