/* @ids: array JSON di id dei dispositivi; li toglie da devicesIds dei gruppi che li contengono.
   Come per le stanze la lista si riscrive con i dispositivi rimasti; un gruppo senza dispositivi resta con NULL */
UPDATE devices_groups
SET devicesIds = (
	SELECT group_concat(d.id, ',' ORDER BY d.id)
	FROM devices d
	WHERE d.id NOT IN (SELECT value FROM json_each(@ids))
		AND instr(
			',' || replace(COALESCE(devices_groups.devicesIds, ''), ' ', '') || ',',
			',' || d.id || ','
		) > 0
)
WHERE EXISTS (
	SELECT 1
	FROM json_each(@ids) removed
	WHERE instr(
		',' || replace(COALESCE(devices_groups.devicesIds, ''), ' ', '') || ',',
		',' || removed.value || ','
	) > 0
);
