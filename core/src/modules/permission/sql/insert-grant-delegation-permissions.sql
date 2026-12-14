/*
	permissions: string;	JSON dei nomi dei permessi, per json_each
	la concessione è quella inserita nella stessa transazione da insert-grant-delegation.sql; subscriber resta
	NULL finché qualcuno non apre il link del QR
*/
INSERT INTO grant_delegations_permissions (delegation, permission)
SELECT
	(SELECT seq FROM sqlite_sequence WHERE name = 'grant_delegations'),
	p.value
FROM json_each(@permissions) p;
