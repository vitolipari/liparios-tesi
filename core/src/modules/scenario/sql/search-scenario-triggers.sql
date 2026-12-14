/* @ids: array JSON di id degli scenari; eventi di ogni scenario con il dispositivo e la chiave del canale */
SELECT
	t.id,
	t.scenario,
	t.channel,
	c.device,
	c.channel_key,
	t.event_value_from,
	t.event_value_to,
	t.event_value_at
FROM scenario_triggers t
INNER JOIN device_channels c
	ON c.id = t.channel
WHERE t.scenario IN (SELECT value FROM json_each(@ids))
ORDER BY
	t.scenario ASC,
	t.id ASC
;
