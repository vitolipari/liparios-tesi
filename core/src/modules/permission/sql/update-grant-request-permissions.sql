/*
	id: number;				id della richiesta
	delegator: number;		id dell'autorizzatore
	permissions: string;	JSON dei permessi concessi (quelli che ha anche l'autorizzatore), per json_each
	la richiesta si conferma una volta sola: se un suo permesso ha già l'autorizzatore non si scrive nulla
*/
UPDATE grant_requests_permissions
SET delegator = @delegator
WHERE request = @id
	AND permission IN (SELECT p.value FROM json_each(@permissions) p)
	AND NOT EXISTS (
		SELECT 1
		FROM grant_requests_permissions grp
		WHERE grp.request = @id
			AND grp.delegator IS NOT NULL
	);
