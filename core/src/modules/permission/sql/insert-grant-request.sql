/*
	subscriber: number;		id di chi chiede i permessi
	exp: string;			scadenza AAAAMMGG, ultimo giorno valido
*/
INSERT INTO grant_requests (subscriber, exp)
VALUES (@subscriber, @exp);
