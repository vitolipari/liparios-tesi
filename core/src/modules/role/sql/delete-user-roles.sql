/*
	profile: number;		id dell'utente
	MASTER non si toglie: dalla PWA non si assegna e non si revoca
*/
DELETE FROM profiles_roles
WHERE profile = @profile
	AND role <> 'MASTER';
