/* @ids: array JSON di id dei dispositivi; li toglie da device_list delle stanze che li contengono.
   La lista si riscrive con i dispositivi rimasti che vi compaiono, così non conta com'era scritta
   (spazi, virgole in più, id ripetuti); una stanza senza dispositivi resta con la lista vuota */
UPDATE zones
SET device_list = COALESCE(
	(
		SELECT group_concat(d.id, ',' ORDER BY d.id)
		FROM devices d
		WHERE d.id NOT IN (SELECT value FROM json_each(@ids))
			AND instr(
				',' || replace(COALESCE(zones.device_list, ''), ' ', '') || ',',
				',' || d.id || ','
			) > 0
	),
	''
)
WHERE EXISTS (
	SELECT 1
	FROM json_each(@ids) removed
	WHERE instr(
		',' || replace(COALESCE(zones.device_list, ''), ' ', '') || ',',
		',' || removed.value || ','
	) > 0
);
