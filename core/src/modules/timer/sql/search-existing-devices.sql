/* @ids: array JSON di id dei dispositivi; restituisce solo quelli presenti, con tipo e categoria
   e le chiavi dei canali di stato (kind STATE), quelli che i timer comandano (array JSON) */
SELECT
	d.id,
	UPPER(TRIM(d.type)) AS type,
	device_type.category,
	(
		SELECT json_group_array(c.channel_key)
		FROM device_channels c
		WHERE c.device = d.id
			AND c.kind = 'STATE'
	) AS channelKeysJson
FROM devices d
LEFT JOIN devices_types device_type
	ON device_type.id = UPPER(TRIM(d.type))
WHERE d.id IN (SELECT value FROM json_each(@ids))
;
