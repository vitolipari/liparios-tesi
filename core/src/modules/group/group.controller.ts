import {Request, Response} from "express";
import {createGroup, deleteGroup, deleteGroups, editGroup, getGroups} from "./group.service";
import {GroupType} from "./group.model";
import {getLastElementOr, log} from "../../utils/utils";

/**
 * Ricerca dei gruppi
 * @param request
 * @param response
 */
export const groupsRequest = (request: Request, response: Response): any => {
	log('controller per groupsRequest');
	
	// valori di default per il fallback
	let pageSize: number            = parseInt(<string>request.query.pagesize)   || 100;
	let pageNumber: number          = parseInt(<string>request.query.pagenumber) || 1;
	let filterBy_name: string        = <string>request.query.name                 || '';
	let idRange: number[]           = String(request.query.id || '').split(',').map((id: string) => parseInt(id)).filter((id: number) => !isNaN(id));
	let filterBy_idRange: number[]   = [1, Math.pow(2, 30)];    // tutti
	if(idRange.length === 2) {
		filterBy_idRange = idRange;
	}
	else {
		if(idRange.length === 1) {
			filterBy_idRange = [idRange[0], idRange[0]];
		}
	}
	let devicesIds: number[] = String(request.query.devices || '').split(',').map((id: string) => parseInt(id)).filter((id: number) => !isNaN(id));
	
	
	let params = {
		pageSize,
		pageNumber,
		filterBy_name,
		filterBy_idRange,
		devicesIds
	}
	
	return (
		getGroups(params)
			.then((result: GroupType[]) => {
				response.send(result)
			})
			.catch((e: any) => {
				log('errore al search groups');
				log(e);
				response.status(400).send(e);
			})
	)
}


/**
 * Dettaglio di un gruppo
 * @param request
 * @param response
 */
export const groupRequest = (request: Request, response: Response): any => {
	log('controller per GET groupRequest');
	const id: number = parseInt(<string>request.params.id);
	let params = {
		pageSize: 1,
		pageNumber: 1,
		filterBy_name: '',
		filterBy_idRange: [id, id],
		devicesIds: []
	}
	return (
		getGroups(params)
			.then((result: GroupType[]) => {
				response.send({status: 'SUCCESS', data: result.reduce(getLastElementOr, null), note: ''})
			})
			.catch((e: any) => {
				log('errore al get group');
				log(e);
				response.status(400).send(e);
			})
	)
}

/**
 * Creazione di un nuovo gruppo
 * @param request
 * @param response
 */
export const createGroupRequest = (request: Request, response: Response): any => {
	log('controller per POST groupRequest');
	return (
		createGroup(request.body)
			.then((result: GroupType) => {
				response.send({status: 'SUCCESS', data: result, note: ''})
			})
			.catch((e: any) => {
				log('errore al create group');
				log(e);
				response.status(400).send({status: 'ERROR', data: null, note: e?.message || ''});
			})
	)
}

/**
 * Modifica di un gruppo
 * @param request
 * @param response
 */
export const editGroupRequest = (request: Request, response: Response): any => {
	log('controller per PUT groupRequest');
	return (
		editGroup(parseInt(''+ request.params.id), request.body)
			.then((result: GroupType) => {
				response.send(result)
			})
			.catch((e: any) => {
				log('errore al edit group');
				log(e);
				response.status(400).send(e);
			})
	)
}


/**
 * Eliminazione di una lista di gruppi
 * @param request
 * @param response
 */
export const deleteGroupsRequest = (request: Request, response: Response): any => {
	log('controller per DELETE groupsRequest');
	return (
		deleteGroups((<string>request.query.ids))
			.then((result: any) => {
				response.send({status: 'SUCCESS', data: result, note: ''})
			})
			.catch((e: any) => {
				log('errore al delete groups');
				log(e);
				response.status(400).send(e);
			})
	)
}


/**
 * Eliminazione di un gruppo
 * @param request
 * @param response
 */
export const deleteGroupRequest = (request: Request, response: Response): any => {
	log('controller per DELETE groupRequest');
	return (
		deleteGroup(parseInt(<string>request.params.id))
			.then((result: GroupType | null) => {
				response.send({status: 'SUCCESS', data: result, note: ''})
			})
			.catch((e: any) => {
				log('errore al delete group');
				log(e);
				response.status(400).send(e);
			})
	)
}
