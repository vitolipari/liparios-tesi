/* catalogo dei permessi, per il drawer «Richiedi permesso» del profilo */
SELECT
	per.name,
	per.description
FROM permissions per
ORDER BY per.name;
