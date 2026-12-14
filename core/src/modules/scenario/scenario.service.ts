import {
	ScenarioActionEntity,
	ScenarioActionRow, ScenarioActionRowEntity,
	ScenarioChannelRow,
	ScenarioDeviceAction, ScenarioDTOType,
	ScenarioEntity, ScenarioRowEntity,
	ScenarioRowsType,
	ScenarioSearchParamsRequestType,
	ScenarioTriggerEntity,
	ScenarioTriggerRow, ScenarioTriggerRowEntity,
	ScenarioTriggerType,
	ScenarioType
} from "./scenario.models";
import {
	eraseScenarios,
	getScenarioActions,
	getScenarioChannels,
	getScenarioTriggers,
	newScenario,
	searchScenarios,
	updateScenario
} from "./scenario.repository";
import {getLastElementOr, log} from "../../utils/utils";
import {searchForDevices} from "../device/device.service";
import {
	traduceScenarioDtoToObj, traduceScenarioEntityToObject, traduceScenarioObjectToEntity,
	translateScenarioRowEntityToScenarioEntity
} from "./scenario.mapper";
import {DeviceType} from "../device/device.model";
import {reloadScenarios} from "./scenario.engine";


// DeviceType dei dispositivi indicati, con la stessa ricerca di GET /devices; nessuna lettura con la lista vuota,
// perché searchForDevices senza id restituisce tutti i dispositivi
const getScenarioDevices = (deviceIDs: string[]): Promise<DeviceType[]> => {
	
	if( deviceIDs.length === 0 ) {
		return Promise.resolve([]);
	}
	
	return searchForDevices({ids: deviceIDs, pageSize: deviceIDs.length, pageNumber: 1});
};

// ricerca degli scenari con eventi e azioni: unica lettura per ricerca, lista completa e dettaglio; i dispositivi di
// eventi e azioni sono DeviceType, come in GET /devices
export const getScenarios = (params: ScenarioSearchParamsRequestType): Promise<ScenarioType[]> => {
	
	if( params.id !== undefined && !(Number.isInteger(params.id) && params.id > 0) ) {
		return Promise.reject(new Error('id non valido nella ricerca degli scenari'));
	}
	
	return searchScenarios(params)
		.then((scenarios: ScenarioEntity[]) => {
			
			// id dei dispositivi senza doppioni; uno scenario senza eventi o senza azioni ha righe con il dispositivo null
			let triggerDeviceIDs: string[] = Array.from(new Set(
				scenarios
					.filter((scenario: ScenarioEntity) => !!scenario.trigger_device)
					.map((scenario: ScenarioEntity) => ''+ scenario.trigger_device)
			));
			
			let actionDeviceIDs: string[] = Array.from(new Set(
				scenarios
					.filter((scenario: ScenarioEntity) => !!scenario.action_device)
					.map((scenario: ScenarioEntity) => ''+ scenario.action_device)
			));
			
			return Promise.all([
				scenarios,
				Promise.allSettled([
					getScenarioDevices(triggerDeviceIDs),
					getScenarioDevices(actionDeviceIDs)
				])
			] as [ScenarioEntity[], Promise<PromiseSettledResult<DeviceType[]>[]>]);
		})
		.then(([scenarios, devicesList]: [ScenarioEntity[], PromiseSettledResult<DeviceType[]>[]]) => {
			
			if( !devicesList.every((result: PromiseSettledResult<DeviceType[]>) => result.status === 'fulfilled') ) {
				log('errore in getScenarios: lettura dei dispositivi di eventi e azioni');
				log(devicesList);
				return Promise.reject(new Error('dispositivi degli scenari non letti'));
			}
			
			let [triggerDevices, actionDevices]: DeviceType[][] =
				devicesList
					.map((result: PromiseSettledResult<DeviceType[]>) => (result.status === 'fulfilled') ? result.value : [])
			;
			
			// suddivisione per singolo scenario, nell'ordine della query
			let scenarioIDs: number[] = [];
			scenarios
				.map((scenario: ScenarioEntity) => scenario.id)
				.forEach((scenarioID: number) => {
					if( !scenarioIDs.includes(scenarioID) ) {
						scenarioIDs.push(scenarioID);
					}
				})
			;
			
			let scenariosObj: ScenarioType[] = [];
			scenarioIDs
				.forEach((scenarioID: number) => {
					scenariosObj = [
						...scenariosObj,
						traduceScenarioEntityToObject(
							scenarios.filter((scenario: ScenarioEntity) => scenario.id === scenarioID),
							triggerDevices,
							actionDevices
						)
					];
				})
			;
			
			return scenariosObj;
		})
		.catch((e: any) => {
			log('errore in getScenarios: scenari, eventi e azioni');
			log(e);
			return Promise.reject(e);
		});
};

// scenario con l'id indicato, null se non esiste
const getScenarioByID = (scenarioID: number): Promise<ScenarioType | null> => (
	getScenarios({id: scenarioID})
		.then((scenarios: ScenarioType[]) => scenarios.reduce(getLastElementOr, null))
		.catch((e: any) => {
			log(`errore in getScenarioByID: lettura dello scenario ${scenarioID}`);
			log(e);
			return Promise.reject(e);
		})
);

// canale del dispositivo con la chiave indicata, null se il dispositivo non lo ha
const findScenarioChannel = (channels: ScenarioChannelRow[], deviceID: number, channelKey: string): ScenarioChannelRow | null => (
	channels
		.filter((channel: ScenarioChannelRow) => channel.device === deviceID && channel.channel_key === channelKey)
		.reduce(getLastElementOr, null)
);







// nuovo scenario con eventi e azioni; restituisce lo scenario salvato, come lo legge la ricerca
export const createScenario = (scenario: ScenarioDTOType): Promise<number[]> => {
	
	if( !scenario?.name || (''+ scenario.name).trim() === '' ) {
		return Promise.reject(new Error('il nome dello scenario è obbligatorio'));
	}
	
	
	return (
		
		// traduzione da DTO a Obj
		traduceScenarioDtoToObj(scenario)
			.then((scnr: ScenarioType) => {
				
				// traduzione da Obj a Entity
				let scenarioEntity: {
					scenarioEntity: ScenarioRowEntity,
					triggerEntity: ScenarioTriggerRowEntity[],
					actionEntity: ScenarioActionRowEntity[]
				} = traduceScenarioObjectToEntity(scnr);
				
				
				return (
					// salvataggio, scrittura a database
					newScenario( scenarioEntity )
						.then((scenarioIDs: number[]) => scenarioIDs)
						.then((scenarioIDs: number[]) => (
							reloadScenarios())
								.then(() => scenarioIDs)
								.catch((e: any) => Promise.reject(e))
						)
						.catch((e: any) => {
							log('errore in createScenario');
							log(e);
							return Promise.reject(e);
						})
				);
				
			})
	)
	
}





// modifica dello scenario con l'id della rotta: stesso DTO e stesse traduzioni della creazione (decisione di Vito del
// 05/11); eventi e azioni sono sostituiti da quelli arrivati
export const editScenario = (scenarioID: number, scenario: ScenarioDTOType): Promise<any[]> => {

	if( !Number.isInteger(scenarioID) || scenarioID <= 0 ) {
		return Promise.reject(new Error('id dello scenario non valido'));
	}

	if( !scenario?.name || (''+ scenario.name).trim() === '' ) {
		return Promise.reject(new Error('il nome dello scenario è obbligatorio'));
	}


	return (
		Promise.all([
			getScenarioByID(scenarioID),
			// traduzione da DTO a Obj
			traduceScenarioDtoToObj(scenario)
		])
			.then(([savedScenario, scnr]: [ScenarioType | null, ScenarioType]) => {

				if( !savedScenario ) {
					return Promise.reject(new Error('scenario inesistente'));
				}

				// traduzione da Obj a Entity con l'id della rotta, poi salvataggio, scrittura a database
				return updateScenario( traduceScenarioObjectToEntity(scnr, scenarioID) );
			})
			.then((result: any[]) => Promise.all([result, reloadScenarios()]))
			.then(([result]: any[]) => result)
			.catch((e: any) => {
				log('errore in editScenario: salvataggio della modifica');
				log(e);
				return Promise.reject(e);
			})
	);

}




export const deleteScenarios = (ids: string): Promise<number> => {
	
	const scenarioIds = Array.from(new Set(
		String(ids || '')
			.split(',')
			.map((id: string) => parseInt(id.trim()))
			.filter((id: number) => Number.isInteger(id) && id > 0)
	));
	
	return (
		 eraseScenarios(scenarioIds)
	 );
}

