import {Request, Response, NextFunction} from "express";
import {EventTimerType, TimerType} from "./timer.models";
import {deleteTimers, disableTimer, enableTimer, saveNewTimer, searchTimers, setTimerDevices, updateTimer} from "./timer.service";
import {refreshTimerAgenda} from "./timer.scheduler";

// ricarica l'agenda dello scheduler dopo una modifica; un errore non cambia la risposta HTTP
export const reloadTimerAgenda = (reason: string): void => {
	refreshTimerAgenda()
		.then(() => log(`agenda dei timer ricaricata: ${reason}`))
		.catch((e: any) => {
			log(`errore nella ricarica dell'agenda dei timer: ${reason}`);
			log(e);
		})
	;
};
import {deleteRooms} from "../room/room.service";
import {DeviceType, ZoneType} from "../device/device.model";
import {log} from "../../utils/utils";

export const searchTimersRequest = (request: Request, response: Response, nextAction: NextFunction) => {
	
	
	log('controller timers');
	/*
	parametri arrivati = {
        id?: number | number[];
        name?: string;
        almoststartat?: string | number;
        almoststopat?: string | number;
        isinholidays?: boolean;
        pagesize?: number;
        pagenumber?: number;
    }
	 */
	
	// valori di default per il fallback
	let timerParams: any = {
		pagesize:           parseInt(<string>request.query.pagesize)   || 100,
		pagenumber:         parseInt(<string>request.query.pagenumber) || 1,
		name:               <string>request.query.name                 || null,
		has_holidays:       null
	}
	
	if(!!(<string>request.query.isinholidays)) {
		timerParams.has_holidays =
			((''+ <string>request.query.isinholidays).trim().toLowerCase() == '1')
				? 1
				: (
					((''+ <string>request.query.isinholidays).trim().toLowerCase() == 'true')
						? 1
						: 0
				)
	}

	let idRange: number[] = String(request.query.id || '')
								.split(',')
								.map( (id: string) => parseInt(id)).filter((id: number) => !isNaN(id) );
	let filterBy_idRange: number[]   = [1, Math.pow(2, 30)];    // tutti
	if(idRange.length === 2) {
		filterBy_idRange = idRange;
	}
	else {
		if(idRange.length === 1) {
			filterBy_idRange = [idRange[0], idRange[0]];
		}
	}
	
	timerParams.idf = filterBy_idRange[0];
	timerParams.idt = filterBy_idRange[1];
	
	
	
	let slotParams = {
		startat:            <string>request.query.almoststartat        || undefined,
		stopat:             <string>request.query.almoststopat         || undefined
	}
	
	log('parametri presi nel controller');
	log({...timerParams, ...slotParams});
	
	return (
		searchTimers(timerParams, slotParams)
			.then((result: any) => {
				response.send(result)
			})
			.catch((e: any) => {
				log('errore al search timers');
				log(e);
				nextAction(e);
			})
	);
	
	
}

export const getRunningTimerRequest = (request: Request, response: Response, nextAction: NextFunction) => {

}

export const getTimerRequest = (request: Request, response: Response, nextAction: NextFunction) => {}



export const toggleTimerRequest = (request: Request, response: Response, nextAction: NextFunction) => {
	log('edit timer | toggle');
	let action: Promise<boolean>;
	if( request.query.enabled !== undefined) {
		if( (''+ request.query.enabled).trim().toLowerCase() === 'true' ) {
			action = enableTimer( parseInt(''+ request.params.id) )
		}
		else {
			action = disableTimer( parseInt(''+ request.params.id) )
		}
		
		action
			.then((result: any) => {
				reloadTimerAgenda('abilitazione del timer');
				response.send(result)
			})
			.catch((e: any) => {
				log('errore al toggleTimerRequest');
				log(e);
				nextAction(e);
			})
	}
	else {
		log('errore al toggleTimerRequest, parametro non arrivato');
		nextAction('errore al toggleTimerRequest, parametro non arrivato');
	}
}



export const createTimerRequest = (request: Request, response: Response, nextAction: NextFunction) => {

	try {
		
		// controllo dati
		if(!request.body.name) {
			log('manca il nome al timer');
			log('manca il nome al timer');
			nextAction('manca il nome al timer')
		}
		
		let voidTimerObject: TimerType = {
			enabled: false,
			note: "",
			id: 0,
			name: "",
			dayMinutes: [],
			dayMinutesPack: "",
			start: "",
			end: "",
			dateFormat: "",
			weekDays: [],
			avoidDate: [],
			isHolidays: false
		}
		
		// tutti i campi del timer che non sono presenti nel body
		if(
			Object.keys(voidTimerObject)
				.filter( (field: string) => !Object.keys(request.body).includes(field))
				.length
				> 0
		) {
			// TODO formato timer errato
		}
		
		log('controller create new timer');
		saveNewTimer(request.body)
			.then((data: EventTimerType[]) => {
				reloadTimerAgenda('nuovo timer');
				response.send(data);
			})
			.catch((e: any) => {
				log('errore in save new timer');
				log(e);
				nextAction(e);
			})
	}
	catch (error) {
		log('catch in save new timer');
		log(error);
		nextAction(error)
	}
	
	
	
}

export const updateTimerRequest = (request: Request, response: Response, nextAction: NextFunction) => {
	log('edit timer | update');
	let action: Promise<EventTimerType[]>;
	if( !!request.body && !!request.body.name ) {
		action = updateTimer( parseInt(''+ request.params.id), request.body )

		action
			.then((result: EventTimerType[]) => {
				reloadTimerAgenda('modifica del timer');
				response.send(result)
			})
			.catch((e: any) => {
				log('errore al updateTimerRequest');
				log(e);
				nextAction(e);
			})
	}
	else {
		log('errore al updateTimerRequest, timer non arrivato');
		nextAction('errore al updateTimerRequest, timer non arrivato');
	}
}

export const deleteTimerRequest = (request: Request, response: Response, nextAction: NextFunction) => {}

export const deleteTimersRequest = (request: Request, response: Response, nextAction: NextFunction) => {
	
	log('controller per DELETE deleteTimersRequest');
	deleteTimers(''+ (request.query.ids || ''))
		.then(() => {
			reloadTimerAgenda('cancellazione dei timer');
			response.send({status: 'SUCCESS'})
		})
		.catch((e: any) => {
			log('errore al delete timers');
			log(e);
			response.status(400).send(e);
		})
	
}



// associa al timer i dispositivi indicati in ?ids=1,3 (sostituisce quelli di prima) e risponde con i loro DeviceType;
// per le tapparelle tramite relè &openIn=, &closeIn=, &openOut=, &closeOut= dicono cosa fare a inizio e fine slot
export const updateTimerDevicesRequest = (request: Request, response: Response, nextAction: NextFunction) => {
	log('controller per PUT updateTimerDevicesRequest');
	setTimerDevices(
		parseInt(''+ request.params.id),
		''+ (request.query.ids || ''),
		{
			openIn: ''+ (request.query.openIn || ''),
			closeIn: ''+ (request.query.closeIn || ''),
			openOut: ''+ (request.query.openOut || ''),
			closeOut: ''+ (request.query.closeOut || '')
		}
	)
		.then((devices: DeviceType[]) => {
			reloadTimerAgenda('dispositivi del timer');
			response.send(devices);
		})
		.catch((e: any) => {
			log('errore in updateTimerDevicesRequest');
			log(e);
			response.status(400).send({status: 'ERROR', data: null, note: e?.message || ''});
		})
}
