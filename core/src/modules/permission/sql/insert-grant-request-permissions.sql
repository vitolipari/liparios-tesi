/*
	permissions: string;	JSON dei nomi dei permessi, per json_each
	la richiesta è quella inserita nella stessa transazione da insert-grant-request.sql; delegator resta NULL
	finché un autorizzatore non conferma
*/
INSERT INTO grant_requests_permissions (request, permission)
SELECT
	(SELECT seq FROM sqlite_sequence WHERE name = 'grant_requests'),
	p.value
FROM json_each(@permissions) p;
