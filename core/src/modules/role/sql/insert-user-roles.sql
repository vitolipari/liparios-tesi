/*
	profile: number;		id dell'utente
	roles: string;			JSON dei nomi dei ruoli, per json_each
	si scrivono solo i ruoli del catalogo e solo se l'utente esiste: un id sbagliato non lascia righe orfane
*/
INSERT INTO profiles_roles (role, profile)
SELECT
	ro.name,
	@profile
FROM roles ro
WHERE ro.name IN (SELECT r.value FROM json_each(@roles) r)
	AND EXISTS (SELECT 1 FROM profiles pr WHERE pr.id = @profile);
