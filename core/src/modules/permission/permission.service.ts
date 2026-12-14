import moment from "moment";
import {getLastElementOr, log} from "../../utils/utils";
import {
	DelegationRow,
	DelegationType,
	GrantPermissionsRequestType,
	GrantRequestRow,
	GrantRequestSearchParamsRequestType,
	GrantRequestType,
	PermissionType
} from "./permission.model";
import {
	insertDelegation,
	insertGrantRequest,
	searchDelegation,
	searchGrantRequests,
	searchPermissions,
	updateDelegationPermissions,
	updateGrantRequestPermissions
} from "./permission.repository";


// salva la richiesta di permessi dell'utente e restituisce il suo id, che la PWA mette nel QR: i permessi devono
// essere nel catalogo e la scadenza non già passata
export const createGrantRequest = (userID: number, params: GrantPermissionsRequestType): Promise<number> => (
	
	searchPermissions()
		.then((catalog: PermissionType[]) => {
			
			let permissions: string[] = Array.from(new Set(
				(Array.isArray(params.permissions) ? params.permissions : [])
					.map((permission: string) => (''+ permission).trim())
			));
			
			let catalogNames: string[] =
				catalog
					.map((permission: PermissionType) => permission.name)
			;
			
			let unknownPermissions: string[] =
				permissions
					.filter((permission: string) => !catalogNames.includes(permission))
			;
			
			let exp: moment.Moment = moment(''+ params.exp, 'YYYY-MM-DD', true);
			
			if( permissions.length === 0 ) {
				return Promise.reject(new Error('Permessi non validi: serve almeno un permesso da richiedere'));
			}
			
			if( unknownPermissions.length > 0 ) {
				return Promise.reject(new Error(`Permessi non validi, assenti dal catalogo: ${ unknownPermissions.join(',') }`));
			}
			
			if( !exp.isValid() ) {
				return Promise.reject(new Error('Scadenza della richiesta non valida: serve una data AAAA-MM-GG'));
			}
			
			if( exp.isBefore(moment(), 'day') ) {
				return Promise.reject(new Error('Scadenza della richiesta non valida: la data è già passata'));
			}
			
			return insertGrantRequest(userID, permissions, exp.format('YYYYMMDD'));
		})
		.then((requestID: number) => requestID)
		.catch((e: any) => {
			log(`errore in createGrantRequest: richiesta di permessi dell'utente ${ userID }`);
			log(e);
			return Promise.reject(e);
		})
);

// ricerca delle richieste di permessi: le righe, una per permesso, si raggruppano per richiesta
export const getGrantRequests = (params: GrantRequestSearchParamsRequestType): Promise<GrantRequestType[]> => (
	
	searchGrantRequests(params)
		.then((rows: GrantRequestRow[]) => {
			
			let requestIDs: number[] = Array.from(new Set(
				rows
					.map((row: GrantRequestRow) => row.request_id)
			));
			
			return (
				requestIDs
					.map((requestID: number) => {
						
						let requestRows: GrantRequestRow[] =
							rows
								.filter((row: GrantRequestRow) => row.request_id === requestID)
						;
						
						let header: GrantRequestRow = requestRows.reduce(getLastElementOr, null);
						
						let grantRequestObj: GrantRequestType = {
							id: header.request_id,
							subscriber: header.request_subscriber,
							subscriberName: header.subscriber_name || '',
							exp: moment(''+ header.request_exp, 'YYYYMMDD').format('YYYY-MM-DD'),
							permissions: [],
							confirmedPermissions: [],
							delegator: null
						};
						
						requestRows
							.forEach((row: GrantRequestRow) => {
								
								grantRequestObj.permissions.push({
									name: row.permission_name,
									description: row.permission_description || ''
								});
								
								if( row.permission_delegator !== null ) {
									grantRequestObj.confirmedPermissions.push(row.permission_name);
									grantRequestObj.delegator = row.permission_delegator;
								}
							})
						;
						
						return grantRequestObj;
					})
			);
		})
		.catch((e: any) => {
			log('errore in getGrantRequests: ricerca delle richieste di permessi');
			log(e);
			return Promise.reject(e);
		})
);

// conferma la richiesta: l'autorizzatore concede, dei permessi richiesti, solo quelli che ha anche lui. Una richiesta
// si conferma una volta sola e prima della scadenza; «nega» nella PWA non chiama il Core
export const confirmGrantRequest = (requestID: number, delegatorID: number, delegatorPermissions: string[]): Promise<GrantRequestType> => {
	
	if( !Number.isInteger(requestID) || requestID <= 0 ) {
		return Promise.reject(new Error('Valore di requestID non valido: serve l\'id della richiesta'));
	}
	
	return (
		getGrantRequests({id: requestID})
			.then((grantRequests: GrantRequestType[]): Promise<[GrantRequestType, string[], number]> => {
				
				let grantRequest: GrantRequestType = grantRequests.reduce(getLastElementOr, null);
				
				if( !grantRequest ) {
					return Promise.reject(new Error(`Richiesta di permessi ${ requestID } non trovata`));
				}
				
				if( grantRequest.subscriber === delegatorID ) {
					return Promise.reject(new Error('Conferma non possibile: la richiesta è dell\'autorizzatore stesso'));
				}
				
				if( grantRequest.confirmedPermissions.length > 0 ) {
					return Promise.reject(new Error('Conferma non possibile: la richiesta è già stata confermata'));
				}
				
				if( moment(grantRequest.exp, 'YYYY-MM-DD').isBefore(moment(), 'day') ) {
					return Promise.reject(new Error('Conferma non possibile: la richiesta è scaduta'));
				}
				
				let grantedPermissions: string[] =
					grantRequest.permissions
						.map((permission: PermissionType) => permission.name)
						.filter((permission: string) => delegatorPermissions.includes(permission))
				;
				
				if( grantedPermissions.length === 0 ) {
					return Promise.reject(new Error('Conferma non possibile: l\'autorizzatore non ha nessuno dei permessi richiesti'));
				}
				
				return Promise.all([
					grantRequest,
					grantedPermissions,
					updateGrantRequestPermissions(requestID, delegatorID, grantedPermissions)
				]);
			})
			.then(([grantRequest, grantedPermissions, changes]: [GrantRequestType, string[], number]) => {
				
				// due conferme nello stesso momento: la seconda non scrive nulla
				if( changes === 0 ) {
					return Promise.reject(new Error('Conferma non possibile: la richiesta è stata confermata nello stesso momento da un altro autorizzatore'));
				}
				
				return {
					...grantRequest,
					confirmedPermissions: grantedPermissions,
					delegator: delegatorID
				};
			})
			.catch((e: any) => {
				log(`errore in confirmGrantRequest: conferma della richiesta ${ requestID } da parte dell'utente ${ delegatorID }`);
				log(e);
				return Promise.reject(e);
			})
	);
};

// salva la concessione dei permessi dell'utente e restituisce il suo id, che la PWA mette nel QR: si concedono solo
// permessi che il concedente ha, fino a una scadenza non già passata
export const createDelegation = (userID: number, params: GrantPermissionsRequestType, delegatorPermissions: string[]): Promise<number> => {
	
	let permissions: string[] = Array.from(new Set(
		(Array.isArray(params.permissions) ? params.permissions : [])
			.map((permission: string) => (''+ permission).trim())
	));
	
	let missingPermissions: string[] =
		permissions
			.filter((permission: string) => !delegatorPermissions.includes(permission))
	;
	
	let exp: moment.Moment = moment(''+ params.exp, 'YYYY-MM-DD', true);
	
	if( permissions.length === 0 ) {
		return Promise.reject(new Error('Permessi non validi: serve almeno un permesso da concedere'));
	}
	
	if( missingPermissions.length > 0 ) {
		return Promise.reject(new Error(`Permessi non validi, il concedente non li ha: ${ missingPermissions.join(',') }`));
	}
	
	if( !exp.isValid() ) {
		return Promise.reject(new Error('Scadenza della concessione non valida: serve una data AAAA-MM-GG'));
	}
	
	if( exp.isBefore(moment(), 'day') ) {
		return Promise.reject(new Error('Scadenza della concessione non valida: la data è già passata'));
	}
	
	return (
		insertDelegation(userID, permissions, exp.format('YYYYMMDD'))
			.then((delegationID: number) => delegationID)
			.catch((e: any) => {
				log(`errore in createDelegation: concessione di permessi dell'utente ${ userID }`);
				log(e);
				return Promise.reject(e);
			})
	);
};

// il ricevente prende i permessi della concessione aperta dal link del QR: un solo ricevente, prima della scadenza.
// Lo stesso ricevente può riaprire il link e rileggere i permessi
export const acquireDelegation = (delegationID: number, subscriberID: number): Promise<DelegationType> => {
	
	if( !Number.isInteger(delegationID) || delegationID <= 0 ) {
		return Promise.reject(new Error('Valore di delegationID non valido: serve l\'id della concessione'));
	}
	
	return (
		searchDelegation(delegationID)
			.then((rows: DelegationRow[]): Promise<[DelegationType, number]> => {
				
				let header: DelegationRow = rows.reduce(getLastElementOr, null);
				
				if( !header ) {
					return Promise.reject(new Error(`Concessione di permessi ${ delegationID } non trovata`));
				}
				
				let delegationObj: DelegationType = {
					id: header.delegation_id,
					delegator: header.delegation_delegator,
					delegatorName: header.delegator_name || '',
					exp: moment(''+ header.delegation_exp, 'YYYYMMDD').format('YYYY-MM-DD'),
					permissions: [],
					subscriber: header.permission_subscriber
				};
				
				rows
					.forEach((row: DelegationRow) => {
						delegationObj.permissions.push({
							name: row.permission_name,
							description: row.permission_description || ''
						});
					})
				;
				
				if( delegationObj.delegator === subscriberID ) {
					return Promise.reject(new Error('Ricezione non possibile: la concessione è del concedente stesso'));
				}
				
				if( delegationObj.subscriber !== null && delegationObj.subscriber !== subscriberID ) {
					return Promise.reject(new Error('Ricezione non possibile: i permessi sono già stati ricevuti da un altro utente'));
				}
				
				if( moment(delegationObj.exp, 'YYYY-MM-DD').isBefore(moment(), 'day') ) {
					return Promise.reject(new Error('Ricezione non possibile: la concessione è scaduta'));
				}
				
				return Promise.all([
					delegationObj,
					updateDelegationPermissions(delegationID, subscriberID)
				]);
			})
			.then(([delegationObj, changes]: [DelegationType, number]) => {
				
				// due riceventi nello stesso momento: il secondo non scrive nulla
				if( changes === 0 ) {
					return Promise.reject(new Error('Ricezione non possibile: i permessi sono stati ricevuti nello stesso momento da un altro utente'));
				}
				
				return {
					...delegationObj,
					subscriber: subscriberID
				};
			})
			.catch((e: any) => {
				log(`errore in acquireDelegation: ricezione della concessione ${ delegationID } da parte dell'utente ${ subscriberID }`);
				log(e);
				return Promise.reject(e);
			})
	);
};
