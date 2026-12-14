import {NextFunction, Request, Response} from "express";
import {effectivePermissionsOf} from "../../middleware/permission";
import {
	DelegationType,
	GrantPermissionsRequestType,
	GrantRequestSearchParamsRequestType,
	GrantRequestType,
	PermissionType
} from "./permission.model";
import {searchPermissions} from "./permission.repository";
import {
	acquireDelegation,
	confirmGrantRequest,
	createDelegation,
	createGrantRequest,
	getGrantRequests
} from "./permission.service";
import {log} from "../../utils/utils";


// traduce l'errore nello stato HTTP, come per i dispositivi: il log lo scrive il catch che la chiama.
// La usa anche il modulo dei ruoli
export const handleError =(error: unknown, response: Response, next: NextFunction): void => {
	
	if( error instanceof Error && /non trovat/i.test(error.message) ) {
		response.status(404).send({status: 'ERROR', data: null, note: error.message});
		return;
	}
	
	if( error instanceof Error && /non valid/i.test(error.message) ) {
		response.status(400).send({status: 'ERROR', data: null, note: error.message});
		return;
	}
	
	if( error instanceof Error && /non possibile/i.test(error.message) ) {
		response.status(409).send({status: 'ERROR', data: null, note: error.message});
		return;
	}
	
	next(error);
};




// GET /permissions: catalogo dei permessi, per il drawer «Richiedi permesso» del profilo
export const searchPermissionsRequest = (request: Request, response: Response, next: NextFunction) => {
	
	log('controller per GET searchPermissionsRequest');
	searchPermissions()
		.then((permissions: PermissionType[]) => {
			response.send(permissions);
		})
		.catch((e: any) => {
			log('errore in searchPermissionsRequest');
			log(e);
			handleError(e, response, next);
		})
	;
};



// POST /user/:id/grant-permission-request: l'utente chiede per sé dei permessi fino a una scadenza; la risposta
// porta il requestID del QR
export const createGrantRequestRequest = (request: Request, response: Response, next: NextFunction) => {
	
	log('controller per POST createGrantRequestRequest');
	
	let userID: number = parseInt(''+ request.params.id);
	
	// si chiedono permessi solo per sé
	if( userID !== parseInt(''+ (request as any).user.profile.id) ) {
		response.status(403).send({status: 'ERROR', data: null, note: 'Si possono chiedere permessi solo per il proprio utente'});
		return;
	}
	
	let params: GrantPermissionsRequestType = {
		permissions: request.body?.permissions,
		exp: request.body?.exp
	};
	
	createGrantRequest(userID, params)
		.then((requestID: number) => {
			response.send({requestID: requestID});
		})
		.catch((e: any) => {
			log('errore in createGrantRequestRequest');
			log(e);
			handleError(e, response, next);
		})
	;
};

// GET /grant-permission-requests?id=5: ricerca delle richieste di permessi, per la pagina dell'autorizzatore
export const searchGrantRequestsRequest = (request: Request, response: Response, next: NextFunction) => {
	
	log('controller per GET searchGrantRequestsRequest');
	
	let params: GrantRequestSearchParamsRequestType = {};
	
	// id=5
	if( !!request.query.id ) {
		params.id = parseInt(''+ request.query.id);
	}
	
	if( params.id !== undefined && isNaN(params.id) ) {
		response.status(400).send({status: 'ERROR', data: null, note: 'Valore di id non valido: serve l\'id della richiesta'});
		return;
	}
	
	getGrantRequests(params)
		.then((grantRequests: GrantRequestType[]) => {
			response.send(grantRequests);
		})
		.catch((e: any) => {
			log('errore in searchGrantRequestsRequest');
			log(e);
			handleError(e, response, next);
		})
	;
};

// PUT /grant-permission-request/:requestID: l'autorizzatore conferma la richiesta e concede i permessi richiesti che
// ha anche lui; «nega» non chiama il Core
export const confirmGrantRequestRequest = (request: Request, response: Response, next: NextFunction) => {
	
	log('controller per PUT confirmGrantRequestRequest');
	
	let requestID: number = parseInt(''+ request.params.requestID);
	let delegatorID: number = parseInt(''+ (request as any).user.profile.id);
	
	// permessi effettivi dell'autorizzatore: ruoli e autorizzazioni non scadute, come in requirePermission
	let delegatorPermissions: string[] = Array.from(effectivePermissionsOf(request));
	
	confirmGrantRequest(requestID, delegatorID, delegatorPermissions)
		.then((grantRequest: GrantRequestType) => {
			response.send(grantRequest);
		})
		.catch((e: any) => {
			log('errore in confirmGrantRequestRequest');
			log(e);
			handleError(e, response, next);
		})
	;
};

// POST /user/:id/delegate-permission: l'utente concede alcuni dei suoi permessi fino a una scadenza; la risposta
// porta il delegationID del QR
export const createDelegationRequest = (request: Request, response: Response, next: NextFunction) => {
	
	log('controller per POST createDelegationRequest');
	
	let userID: number = parseInt(''+ request.params.id);
	
	// si concedono solo i propri permessi
	if( userID !== parseInt(''+ (request as any).user.profile.id) ) {
		response.status(403).send({status: 'ERROR', data: null, note: 'Si possono concedere solo i permessi del proprio utente'});
		return;
	}
	
	let params: GrantPermissionsRequestType = {
		permissions: request.body?.permissions,
		exp: request.body?.exp
	};
	
	createDelegation(userID, params, Array.from(effectivePermissionsOf(request)))
		.then((delegationID: number) => {
			response.send({delegationID: delegationID});
		})
		.catch((e: any) => {
			log('errore in createDelegationRequest');
			log(e);
			handleError(e, response, next);
		})
	;
};

// PUT /delegate-permission/:delegationID: chi apre il link del QR riceve i permessi della concessione
export const acquireDelegationRequest = (request: Request, response: Response, next: NextFunction) => {
	
	log('controller per PUT acquireDelegationRequest');
	
	let delegationID: number = parseInt(''+ request.params.delegationID);
	let subscriberID: number = parseInt(''+ (request as any).user.profile.id);
	
	acquireDelegation(delegationID, subscriberID)
		.then((delegation: DelegationType) => {
			response.send(delegation);
		})
		.catch((e: any) => {
			log('errore in acquireDelegationRequest');
			log(e);
			handleError(e, response, next);
		})
	;
};
