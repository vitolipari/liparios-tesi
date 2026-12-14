import {requirePermission} from "../../middleware/permission";
import {NextFunction, Request, Response} from "express";
import {ScenarioSearchParamsRequestType, ScenarioType} from "./scenario.models";
import {createScenario, deleteScenarios, editScenario, getScenarios} from "./scenario.service";
import {activeScenarios, reloadScenarios} from "./scenario.engine";
import {log} from "../../utils/utils";

// rilegge gli scenari del motore dopo una modifica (e lancia gli immediati appena abilitati); un errore non cambia
// la risposta HTTP
export const reloadScenarioEngine = (reason: string): void => {
	reloadScenarios()
		.then(() => log(`scenari del motore ricaricati: ${reason}`))
		.catch((e: any) => {
			log(`errore nella ricarica degli scenari del motore: ${reason}`);
			log(e);
		})
	;
};


export const getRunningScenariosRequest = (request: Request, response: Response, next: NextFunction) => {
	response.send(Array.from(activeScenarios.keys()));
}

// unica GET degli scenari: ricerca, lista completa e dettaglio (?id=3); più scenari con ?ids=1,2, intervallo di id
// con ?idf=1&idt=9
export const searchScenariosRequest = (request: Request, response: Response, next: NextFunction) => {
	log('controller per GET searchScenariosRequest');
	
	
	let params: ScenarioSearchParamsRequestType = {};
	
	// id=44
	if( request.query.id !== undefined ) {
		params.id = parseInt(String(request.query.id || '').trim());
	}
	
	// ids=1,8,22,95,3,14
	params.ids =
		String(request.query.ids || '')
			.split(',')
			.map((id: string) => parseInt(id))
			.filter((id: number) => !isNaN(id))
	;
	if( params.ids.length === 0 ) {
		params.ids = undefined;
	}
	
	params.filter_by_id_range = [1, Math.pow(2, 30)];    // tutti
	// idf=1&idt=99
	if( request.query.idf !== undefined ) {
		params.filter_by_id_range[0] = parseInt(String(request.query.idf || '').trim());
	}
	
	// idf=1&idt=99
	if( request.query.idt !== undefined ) {
		params.filter_by_id_range[1] = parseInt(String(request.query.idt || '').trim());
	}

	
	// ?enabled=true o 1: solo gli abilitati; ogni altro valore: solo i disabilitati; assente: tutti
	// enabled=1
	// enabled=true
	if( request.query.enabled !== undefined ) {
		let enabledFilter: string = (''+ request.query.enabled).trim().toLowerCase();
		params.enabled = (enabledFilter === 'true' || enabledFilter === '1') ? 1 : 0;
	}
	
	// name=Nel mezzo del cammin di nostra vita
	params.name = <string>request.query.name || undefined;
	
	// pagesize=100
	params.pagesize = parseInt(<string>request.query.pagesize) || 100;

	// pagenumber=1
	params.pagenumber = parseInt(<string>request.query.pagenumber) || 1;
	
	// device_trigger=1,2,3,4,5
	params.deviceTrigger =
		String(request.query.device_trigger || '')
			.split(',')
			.map((id: string) => parseInt(id))
			.filter((id: number) => !isNaN(id))
	;
	if( params.deviceTrigger.length === 0 ) {
		params.deviceTrigger = undefined;
	}
	
	
	// device_action=6,7,8,9,10
	params.deviceAction =
		String(request.query.device_action || '')
			.split(',')
			.map((id: string) => parseInt(id))
			.filter((id: number) => !isNaN(id))
	;
	if( params.deviceAction.length === 0 ) {
		params.deviceAction = undefined;
	}
	
	
	// ?is_immediate=true o 1: solo gli immediati; ogni altro valore: solo quelli con eventi; assente: tutti
	// is_immediate=1
	// is_immediate=true
	if( request.query.is_immediate !== undefined ) {
		let isImmediateFilter: string = (''+ request.query.is_immediate).trim().toLowerCase();
		params.isImmediate = (isImmediateFilter === 'true' || isImmediateFilter === '1') ? 1 : 0;
	}
	
	
	return (
		getScenarios(params)
			.then((result: ScenarioType[]) => {
				response.send(result);
			})
			.catch((e: any) => {
				log('errore in searchScenariosRequest');
				log(e);
				response.status(400).send({status: 'ERROR', data: null, note: e?.message || ''});
			})
	);
}

export const createScenariosRequest = (request: Request, response: Response, next: NextFunction) => {
	log('controller per POST createScenariosRequest');
	return (
		createScenario(request.body)
			.then((insertedIDs: number[]) => {
				response.send(insertedIDs);
			})
			.catch((e: any) => {
				log('errore in createScenariosRequest');
				log(e);
				response.status(400).send({status: 'ERROR', data: null, note: e?.message || ''});
			})
	);
}

export const editScenariosRequest = (request: Request, response: Response, next: NextFunction) => {
	log('controller per PUT editScenariosRequest');
	return (
		// stesso DTO della POST; l'id è quello della rotta, non quello del body
		editScenario(parseInt(''+ request.params.id), request.body)
			.then((result: any[]) => {
				log('scenario modificato');
				log(result);
				// reloadScenarioEngine('modifica dello scenario');
				// log('scenari ricaricati');
				response.send(result);
			})
			.catch((e: any) => {
				log('errore in editScenariosRequest');
				log(e);
				response.status(400).send({status: 'ERROR', data: null, note: e?.message || ''});
			})
	);
}

// unica DELETE degli scenari, anche multipla: ?ids=1,2,3
export const deleteScenariosRequest = (request: Request, response: Response, next: NextFunction) => {
	log('controller per DELETE deleteScenariosRequest');
	return (
		deleteScenarios(''+ (request.query.ids || ''))
			.then((result: number) => {
				reloadScenarioEngine('cancellazione degli scenari');
				response.send({status: 'SUCCESS', data: result, note: ''});
			})
			.catch((e: any) => {
				log('errore in deleteScenariosRequest');
				log(e);
				response.status(400).send({status: 'ERROR', data: null, note: e?.message || ''});
			})
	);
}
