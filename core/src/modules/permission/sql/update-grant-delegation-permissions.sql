/*
	id: number;				id della concessione
	subscriber: number;		id di chi la riceve
	un solo ricevente: le righe già ricevute da un altro utente restano come sono, lo stesso ricevente che riapre
	il link riscrive il suo id
*/
UPDATE grant_delegations_permissions
SET subscriber = @subscriber
WHERE delegation = @id
	AND (subscriber IS NULL OR subscriber = @subscriber);
