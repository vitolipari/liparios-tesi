import {loadQuery, operateToDbByFile, operateTransactionToDb, readFromDbByFile} from "../../services/database";
import {
	INSERT_GRANT_DELEGATION_PERMISSIONS_SQL,
	INSERT_GRANT_DELEGATION_SQL,
	INSERT_GRANT_REQUEST_PERMISSIONS_SQL,
	INSERT_GRANT_REQUEST_SQL,
	SEARCH_GRANT_DELEGATION_SQL,
	SEARCH_GRANT_REQUESTS_SQL,
	SEARCH_PERMISSIONS_SQL,
	UPDATE_GRANT_DELEGATION_PERMISSIONS_SQL,
	UPDATE_GRANT_REQUEST_PERMISSIONS_SQL
} from "./permission.sql";
import {DelegationRow, GrantRequestRow, GrantRequestSearchParamsRequestType, PermissionType} from "./permission.model";
import {log} from "../../utils/utils";





// catalogo dei permessi
export const searchPermissions = (): Promise<PermissionType[]> => (
	
	readFromDbByFile(SEARCH_PERMISSIONS_SQL)
		.then((rows: PermissionType[]) => rows)
		.catch((e: any) => {
			log('errore in searchPermissions: lettura di search-permissions.sql');
			log(e);
			return Promise.reject(e);
		})
);

// salva in una transazione la richiesta e i suoi permessi e restituisce l'id della richiesta
export const insertGrantRequest = (subscriberID: number, permissions: string[], exp: string): Promise<number> => (
	
	Promise.all([
		loadQuery(INSERT_GRANT_REQUEST_SQL),
		loadQuery(INSERT_GRANT_REQUEST_PERMISSIONS_SQL)
	])
		.then(([requestSql, permissionsSql]: string[]) => operateTransactionToDb([
			{sql: requestSql, params: {subscriber: subscriberID, exp: exp}},
			{sql: permissionsSql, params: {permissions: JSON.stringify(permissions)}}
		]))
		// il primo risultato è la INSERT su grant_requests
		.then((results: any[]) => parseInt(''+ results[0].lastInsertRowid))
		.catch((e: any) => {
			log('errore in insertGrantRequest: transazione della richiesta di permessi');
			log(e);
			return Promise.reject(e);
		})
);

// righe delle richieste di permessi, una per permesso; un filtro assente arriva alla query come null
export const searchGrantRequests = (params: GrantRequestSearchParamsRequestType): Promise<GrantRequestRow[]> => (
	
	readFromDbByFile(SEARCH_GRANT_REQUESTS_SQL, {
		id: (params.id !== undefined) ? params.id : null
	})
		.then((rows: GrantRequestRow[]) => rows)
		.catch((e: any) => {
			log('errore in searchGrantRequests: lettura di search-grant-requests.sql');
			log(e);
			return Promise.reject(e);
		})
);

// scrive l'autorizzatore sui permessi concessi e restituisce quante righe ha cambiato: 0 se la richiesta era già
// confermata
export const updateGrantRequestPermissions = (requestID: number, delegatorID: number, permissions: string[]): Promise<number> => (
	
	operateToDbByFile(UPDATE_GRANT_REQUEST_PERMISSIONS_SQL, {
		id: requestID,
		delegator: delegatorID,
		permissions: JSON.stringify(permissions)
	})
		.then((result: any) => result.changes)
		.catch((e: any) => {
			log('errore in updateGrantRequestPermissions: scrittura di update-grant-request-permissions.sql');
			log(e);
			return Promise.reject(e);
		})
);

// salva in una transazione la concessione e i suoi permessi e restituisce l'id della concessione
export const insertDelegation = (delegatorID: number, permissions: string[], exp: string): Promise<number> => (
	
	Promise.all([
		loadQuery(INSERT_GRANT_DELEGATION_SQL),
		loadQuery(INSERT_GRANT_DELEGATION_PERMISSIONS_SQL)
	])
		.then(([delegationSql, permissionsSql]: string[]) => operateTransactionToDb([
			{sql: delegationSql, params: {delegator: delegatorID, exp: exp}},
			{sql: permissionsSql, params: {permissions: JSON.stringify(permissions)}}
		]))
		// il primo risultato è la INSERT su grant_delegations
		.then((results: any[]) => parseInt(''+ results[0].lastInsertRowid))
		.catch((e: any) => {
			log('errore in insertDelegation: transazione della concessione di permessi');
			log(e);
			return Promise.reject(e);
		})
);

// righe di una concessione, una per permesso
export const searchDelegation = (delegationID: number): Promise<DelegationRow[]> => (
	
	readFromDbByFile(SEARCH_GRANT_DELEGATION_SQL, {id: delegationID})
		.then((rows: DelegationRow[]) => rows)
		.catch((e: any) => {
			log('errore in searchDelegation: lettura di search-grant-delegation.sql');
			log(e);
			return Promise.reject(e);
		})
);

// scrive il ricevente sui permessi della concessione e restituisce quante righe ha cambiato: 0 se li ha già
// ricevuti un altro utente
export const updateDelegationPermissions = (delegationID: number, subscriberID: number): Promise<number> => (
	
	operateToDbByFile(UPDATE_GRANT_DELEGATION_PERMISSIONS_SQL, {
		id: delegationID,
		subscriber: subscriberID
	})
		.then((result: any) => result.changes)
		.catch((e: any) => {
			log('errore in updateDelegationPermissions: scrittura di update-grant-delegation-permissions.sql');
			log(e);
			return Promise.reject(e);
		})
);
