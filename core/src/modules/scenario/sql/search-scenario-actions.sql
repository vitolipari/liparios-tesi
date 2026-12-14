/* @ids: array JSON di id degli scenari; azioni di ogni scenario, in ordine di esecuzione, con il dispositivo e la
   chiave del canale */
SELECT
	a.id,
	a.scenario,
	a.channel,
	c.device,
	c.channel_key,
	a.action
FROM scenario_actions a
INNER JOIN device_channels c
	ON c.id = a.channel
WHERE a.scenario IN (SELECT value FROM json_each(@ids))
ORDER BY
	a.scenario ASC,
	a.id ASC
;
