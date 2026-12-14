import {
	DatabaseOperation,
	loadQuery,
	operateToDb, operateToDbByFile,
	operateTransactionToDb,
	readFromDbByFile
} from "../../services/database";
import {
	DELETE_SCENARIOS_ACTIONS_SQL,
	DELETE_SCENARIOS_SQL,
	DELETE_SCENARIOS_TRIGGERS_SQL,
	INSERT_SCENARIO_ACTION_SQL,
	INSERT_SCENARIO_SQL,
	INSERT_SCENARIO_TRIGGER_SQL,
	SEARCH_SCENARIO_ACTIONS_SQL,
	SEARCH_SCENARIO_CHANNELS_SQL,
	SEARCH_SCENARIO_TRIGGERS_SQL,
	SEARCH_SCENARIOS_SQL, UPDATE_SCENARIO_ACTION_SQL,
	UPDATE_SCENARIO_SQL, UPDATE_SCENARIO_TRIGGER_SQL
} from "./scenario.sql";
import {
	ScenarioActionEntity,
	ScenarioActionRow, ScenarioActionRowEntity,
	ScenarioChannelRow,
	ScenarioEntity, ScenarioRowEntity,
	ScenarioRowsType,
	ScenarioSearchParamsRequestType,
	ScenarioTriggerEntity,
	ScenarioTriggerRow, ScenarioTriggerRowEntity
} from "./scenario.models";
import {DeviceType} from "../device/device.model";
import {log} from "../../utils/utils";


// filtri della ricerca → parametri di search-scenarios.sql: ci sono tutti, null quando il filtro manca (better-sqlite3
// rifiuta un parametro assente), le liste come JSON per json_each; senza pagesize nessun limite
export const searchScenarios = (parameters: ScenarioSearchParamsRequestType): Promise<ScenarioEntity[]> => {
	
	let idRange: number[] = parameters.filter_by_id_range || [];
	
	return (
		readFromDbByFile(SEARCH_SCENARIOS_SQL, {
			id: (parameters.id !== undefined) ? parameters.id : null,
			ids: !!parameters.ids ? JSON.stringify(parameters.ids) : null,
			idf: (idRange[0] !== undefined) ? idRange[0] : null,
			idt: (idRange[1] !== undefined) ? idRange[1] : null,
			name: parameters.name || null,
			enabled: (parameters.enabled !== undefined) ? parameters.enabled : null,
			isImmediate: (parameters.isImmediate !== undefined) ? parameters.isImmediate : null,
			deviceTrigger: !!parameters.deviceTrigger ? JSON.stringify(parameters.deviceTrigger) : null,
			deviceAction: !!parameters.deviceAction ? JSON.stringify(parameters.deviceAction) : null,
			pagesize: parameters.pagesize || -1,
			pagenumber: parameters.pagenumber || 1
		})
			.then((rows: ScenarioEntity[]) => rows)
			.catch((e: any) => {
				log('errore in searchScenarios: lettura di search-scenarios.sql');
				log(e);
				return Promise.reject(e);
			})
	);
};

// eventi degli scenari indicati, con dispositivo e chiave del canale
export const getScenarioTriggers = (scenarioIDs: number[]): Promise<ScenarioTriggerRow[]> => (
	readFromDbByFile(SEARCH_SCENARIO_TRIGGERS_SQL, {ids: JSON.stringify(scenarioIDs)})
		.then((rows: ScenarioTriggerRow[]) => rows)
		.catch((e: any) => {
			log('errore in getScenarioTriggers: lettura di search-scenario-triggers.sql');
			log(e);
			return Promise.reject(e);
		})
);

// azioni degli scenari indicati in ordine di esecuzione, con dispositivo e chiave del canale
export const getScenarioActions = (scenarioIDs: number[]): Promise<ScenarioActionRow[]> => (
	readFromDbByFile(SEARCH_SCENARIO_ACTIONS_SQL, {ids: JSON.stringify(scenarioIDs)})
		.then((rows: ScenarioActionRow[]) => rows)
		.catch((e: any) => {
			log('errore in getScenarioActions: lettura di search-scenario-actions.sql');
			log(e);
			return Promise.reject(e);
		})
);

// canali dei dispositivi indicati con il loro id: i dispositivi inesistenti non hanno righe
export const getScenarioChannels = (deviceIDs: number[]): Promise<ScenarioChannelRow[]> => (
	readFromDbByFile(SEARCH_SCENARIO_CHANNELS_SQL, {ids: JSON.stringify(deviceIDs)})
		.then((rows: ScenarioChannelRow[]) => rows)
		.catch((e: any) => {
			log('errore in getScenarioChannels: lettura di search-scenario-channels.sql');
			log(e);
			return Promise.reject(e);
		})
);

// una INSERT per ogni evento dello scenario
const scenarioTriggerOperations = (insertTriggerSQL: string, triggers: ScenarioTriggerEntity[]): DatabaseOperation[] => (
	triggers
		.map((trigger: ScenarioTriggerEntity) => ({
			sql: insertTriggerSQL,
			params: {
				scenario: trigger.scenario,
				channel: trigger.channel,
				event_value_from: trigger.event_value_from,
				event_value_to: trigger.event_value_to,
				event_value_at: trigger.event_value_at
			}
		}))
);

// una INSERT per ogni azione dello scenario, nell'ordine in cui sono arrivate
const scenarioActionOperations = (insertActionSQL: string, actions: ScenarioActionEntity[]): DatabaseOperation[] => (
	actions
		.map((action: ScenarioActionEntity) => ({
			sql: insertActionSQL,
			params: {
				scenario: action.scenario,
				channel: action.channel,
				action: action.action
			}
		}))
);




export const updateScenario_alt = (entity: {
	scenarioEntity: ScenarioRowEntity,
	triggerEntity: ScenarioTriggerRowEntity[],
	actionEntity: ScenarioActionRowEntity[]
}): Promise<any> => (
	Promise.allSettled([
		operateToDbByFile(UPDATE_SCENARIO_SQL, entity.scenarioEntity),
		...entity.triggerEntity.map((trigger: ScenarioTriggerRowEntity) => operateToDbByFile(UPDATE_SCENARIO_TRIGGER_SQL, trigger)),
		...entity.actionEntity.map((action: ScenarioActionRowEntity) => operateToDbByFile(UPDATE_SCENARIO_ACTION_SQL, action))
	])
		.then((resultList: any[]) => {
			if (!resultList.every((result: PromiseSettledResult<any>) => result.status === 'fulfilled')) {
				log('errore in editScenario: inserimento dati nuovo scenario');
				log(resultList);
				return (
					Promise.reject(
						new Error(
							resultList
								.filter((result: PromiseSettledResult<any>) => result.status !== 'fulfilled')
								.map((result: any) => result.reason)
								.join('\n')
						)
					)
				);
			}
			return true;
		})
		.catch((e: any) => {
			log('errore in updateScenario_alt: aggiornamenti dello scenario, degli eventi e delle azioni');
			log(e);
			return Promise.reject(e);
		})
);



// nuovo scenario con eventi e azioni in una sola transazione: le righe di eventi e azioni hanno scenario null e
// prendono l'id dello scenario appena inserito da sqlite_sequence (insert-scenario-trigger.sql e
// insert-scenario-action.sql). Le INSERT vanno in sequenza, quindi le azioni restano nell'ordine in cui sono arrivate.
// Restituisce l'id dello scenario e poi quelli delle righe di eventi e azioni
export const newScenario = (entity: {
	scenarioEntity: ScenarioRowEntity,
	triggerEntity: ScenarioTriggerRowEntity[],
	actionEntity: ScenarioActionRowEntity[]
}): Promise<number[]> => (

	Promise.all([
		loadQuery(INSERT_SCENARIO_SQL),
		loadQuery(INSERT_SCENARIO_TRIGGER_SQL),
		loadQuery(INSERT_SCENARIO_ACTION_SQL)
	])
		.then(([
			insertScenarioSQL,
			insertTriggerSQL,
			insertActionSQL
		]: [string, string, string]) => operateTransactionToDb([
			{
				sql: insertScenarioSQL,
				params: entity.scenarioEntity
			},

			...(
				entity.triggerEntity
					.map((trigger: ScenarioTriggerRowEntity) => ({
						sql: insertTriggerSQL,
						params: {...trigger, scenario: null}
					}))
			),

			...(
				entity.actionEntity
					.map((action: ScenarioActionRowEntity) => ({
						sql: insertActionSQL,
						params: {...action, scenario: null}
					}))
			)
		]))
		.then((results: any[]) => (
			results
				.map((result: any) => result.lastInsertRowid)
		))
		.catch((e: any) => {
			log('errore in newScenario: transazione di creazione dello scenario, degli eventi e delle azioni');
			log(e);
			return Promise.reject(e);
		})

);


// versione precedente, fuori transazione: se un evento o un'azione viene rifiutato lo scenario resta salvato a metà, e
// l'ordine delle azioni non è garantito (6/12). Resta finché Vito non decide di toglierla
export const newScenario_old = (entity: {
	scenarioEntity: ScenarioRowEntity,
	triggerEntity: ScenarioTriggerRowEntity[],
	actionEntity: ScenarioActionRowEntity[]
}): Promise<number[]> => (
	
	
	operateToDbByFile(INSERT_SCENARIO_SQL, entity.scenarioEntity)
		// l'id dello scenario passa al passo dopo insieme ai risultati di eventi e azioni
		.then((result: any) => Promise.all([
			result,
			Promise.allSettled([
				...entity.triggerEntity
					.map((trigger: ScenarioTriggerRowEntity) => {
						log('parametri per la tabella dei trigger');
						log({...trigger, scenario: result.lastInsertRowid});
						return {...trigger, scenario: result.lastInsertRowid};
					})
					.map((trigger: ScenarioTriggerRowEntity) => operateToDbByFile(INSERT_SCENARIO_TRIGGER_SQL, trigger)),
				...entity.actionEntity
					.map((action: ScenarioActionRowEntity) => ({...action, scenario: result.lastInsertRowid}))
					.map((action: ScenarioActionRowEntity) => operateToDbByFile(INSERT_SCENARIO_ACTION_SQL, action))
			])
		]))
		.then(([result, resultList]: [any, PromiseSettledResult<any>[]]) => {
			if (!resultList.every((result: PromiseSettledResult<any>) => result.status === 'fulfilled')) {
				log('errore in newScenario: inserimento dati nuovo scenario');
				log(resultList);
				return (
					Promise.reject(
						new Error(
							resultList
								.filter((result: PromiseSettledResult<any>) => result.status !== 'fulfilled')
								.map((result: any) => result.reason)
								.join('\n')
						)
					)
				);
			}
			
			log('result list inserimento dati scenario');
			return ([
				result.lastInsertRowid,
				...resultList
					.map((result: any) => result.value)
					.map((result: any) => result.lastInsertRowid)
			])
		})
		.catch((e: any) => {
			log('errore in newScenario: salvataggio dello scenario, degli eventi e delle azioni');
			log(e);
			return Promise.reject(e);
		})

);



export const updateScenario = (entity: {
	scenarioEntity: ScenarioRowEntity,
	triggerEntity: ScenarioTriggerRowEntity[],
	actionEntity: ScenarioActionRowEntity[]
}) => (
	
	// elimini i trigger
	// elimini le action
	// modifica lo sceanrio
	// insert trigger
	// insert action

	Promise.all([
		loadQuery(DELETE_SCENARIOS_TRIGGERS_SQL),
		loadQuery(DELETE_SCENARIOS_ACTIONS_SQL),
		loadQuery(UPDATE_SCENARIO_SQL),
		loadQuery(INSERT_SCENARIO_TRIGGER_SQL),
		loadQuery(INSERT_SCENARIO_ACTION_SQL)
	])
		.then(([
	        deleteTriggersSQL,
	        deleteActionsSQL,
			updateScenarioSQL,
	        insertTriggerSQL,
	        insertActionSQL
        ]: [string, string, string, string, string]) => operateTransactionToDb([
			// eliminazioni
			{
				sql: deleteTriggersSQL,
				// params: {ids: JSON.stringify( entity.triggerEntity.map(t => t.id) )}
				params: {ids: JSON.stringify( [entity.scenarioEntity.id] )}
			},
			{
				sql: deleteActionsSQL,
				// params: {ids: JSON.stringify( entity.actionEntity.map(a => a.id) )}
				params: {ids: JSON.stringify( [entity.scenarioEntity.id] )}
			},
			// aggiornamento
			{
				sql: updateScenarioSQL,
				params: {
					id: entity.scenarioEntity.id,
					name: entity.scenarioEntity.name,
					enabled: entity.scenarioEntity.enabled,
					description: entity.scenarioEntity.description,
					is_immediate: entity.scenarioEntity.is_immediate,
					weeks: entity.scenarioEntity.weeks,
					is_holidays: entity.scenarioEntity.is_holidays,
					begin_time: entity.scenarioEntity.begin_time,
					end_time: entity.scenarioEntity.end_time
				}
			},
			
			// inserimenti
			...(
				entity.triggerEntity
					.map((trigger: ScenarioTriggerRowEntity) => ({
						sql: insertTriggerSQL,
						params: trigger
					}))
			),
			
			...(
				entity.actionEntity
					.map((action: ScenarioActionRowEntity) => ({
						sql: insertActionSQL,
						params: action
					}))
			)
		]))
		.then((result: any[]) => result)
		.catch((e: any) => {
			log('errore in updateScenario: transazione di modifica dello scenario, degli eventi e delle azioni');
			log(e);
			return Promise.reject(e);
		})

)


// modifica dello scenario: campi aggiornati, eventi e azioni sostituiti da quelli nuovi, in una sola transazione
export const updateScenario_old = (scenario: ScenarioEntity, rows: ScenarioRowsType): Promise<number> => (
	Promise.all([
		loadQuery(UPDATE_SCENARIO_SQL),
		loadQuery(DELETE_SCENARIOS_TRIGGERS_SQL),
		loadQuery(DELETE_SCENARIOS_ACTIONS_SQL),
		loadQuery(INSERT_SCENARIO_TRIGGER_SQL),
		loadQuery(INSERT_SCENARIO_ACTION_SQL)
	])
		.then(([updateScenarioSQL, deleteTriggersSQL, deleteActionsSQL, insertTriggerSQL, insertActionSQL]: [string, string, string, string, string]) => operateTransactionToDb([
			{
				sql: updateScenarioSQL,
				params: {
					id: scenario.id,
					name: scenario.name,
					enabled: scenario.enabled,
					description: scenario.description,
					is_immediate: scenario.is_immediate
				}
			},
			{
				sql: deleteTriggersSQL,
				params: {ids: JSON.stringify([scenario.id])}
			},
			{
				sql: deleteActionsSQL,
				params: {ids: JSON.stringify([scenario.id])}
			},
			...scenarioTriggerOperations(insertTriggerSQL, rows.triggers),
			...scenarioActionOperations(insertActionSQL, rows.actions)
		]))
		.then(() => scenario.id)
		.catch((e: any) => {
			log('errore in updateScenario: transazione di modifica');
			log(e);
			return Promise.reject(e);
		})
);

// elimina gli scenari con i loro eventi e le loro azioni; restituisce quanti scenari ha eliminato
export const eraseScenarios = (scenarioIDs: number[]): Promise<number> => (
	Promise.all([
		DELETE_SCENARIOS_TRIGGERS_SQL,
		DELETE_SCENARIOS_ACTIONS_SQL,
		DELETE_SCENARIOS_SQL
	]
		.map((sqlFile: string) => loadQuery(sqlFile))
	)
		.then((queries: string[]) => operateTransactionToDb(
			queries
				.map((sql: string): DatabaseOperation => ({
					sql,
					params: {ids: JSON.stringify(scenarioIDs)}
				}))
		))
		// l'ultimo risultato è la DELETE su scenarios
		.then((results: any[]) => results[results.length - 1].changes)
		.catch((e: any) => {
			log('errore in eraseScenarios: transazione di cancellazione');
			log(e);
			return Promise.reject(e);
		})
);
