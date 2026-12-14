/*
	delegator: number;		id di chi concede i permessi
	exp: string;			scadenza AAAAMMGG, ultimo giorno valido
*/
INSERT INTO grant_delegations (delegator, exp)
VALUES (@delegator, @exp);
