/* @id: id del dispositivo; @name: nuovo nome; @usage: voce di catalogo per uso (LAMP, SOCKET, …),
   NULL per le voci di catalogo per tipo. Il tipo funzionale non cambia (variante A) */
UPDATE devices
SET
	name = @name,
	usage = @usage
WHERE id = @id
;
