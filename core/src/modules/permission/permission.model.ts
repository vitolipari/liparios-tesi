
// permesso del catalogo (tabella permissions)
export type PermissionType = {
	name: string;
	description: string;
}

// richiesta di permessi (grant_requests e grant_requests_permissions): chi la fa, cosa chiede e fino a quando.
// confirmedPermissions sono i permessi concessi da chi ha confermato (delegator): vuoto finché nessuno conferma
export type GrantRequestType = {
	id: number;
	subscriber: number;
	subscriberName: string;
	exp: string;					// AAAA-MM-GG, ultimo giorno valido
	permissions: PermissionType[];
	confirmedPermissions: string[];
	delegator: number | null;
}

// concessione di permessi (grant_delegations e grant_delegations_permissions): chi concede, cosa e fino a quando.
// subscriber è chi l'ha ricevuta: null finché nessuno apre il link del QR
export type DelegationType = {
	id: number;
	delegator: number;
	delegatorName: string;
	exp: string;					// AAAA-MM-GG, ultimo giorno valido
	permissions: PermissionType[];
	subscriber: number | null;
}

// corpo di POST /user/:id/grant-permission-request e di POST /user/:id/delegate-permission
export type GrantPermissionsRequestType = {
	permissions?: string[];
	exp?: string;					// AAAA-MM-GG
}

// parametri di GET /grant-permission-requests
export type GrantRequestSearchParamsRequestType = {
	id?: number;
}

// riga di search-grant-requests.sql: una per permesso richiesto
export type GrantRequestRow = {
	request_id: number;
	request_subscriber: number;
	request_exp: string;			// AAAAMMGG
	subscriber_name: string | null;
	permission_name: string;
	permission_description: string | null;
	permission_delegator: number | null;
}

// riga di search-grant-delegation.sql: una per permesso concesso
export type DelegationRow = {
	delegation_id: number;
	delegation_delegator: number;
	delegation_exp: string;			// AAAAMMGG
	delegator_name: string | null;
	permission_name: string;
	permission_description: string | null;
	permission_subscriber: number | null;
}
