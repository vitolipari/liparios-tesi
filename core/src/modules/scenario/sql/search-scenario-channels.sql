/* @ids: array JSON di id dei dispositivi; canali dei dispositivi presenti con il loro id, quello che usano eventi e
   azioni degli scenari, writable (1 se il canale riceve comandi) e value_type (BOOLEAN, NUMBER, STRING) */
SELECT
	c.id,
	c.device,
	c.channel_key,
	c.writable,
	c.value_type
FROM device_channels c
WHERE c.device IN (SELECT value FROM json_each(@ids))
;
