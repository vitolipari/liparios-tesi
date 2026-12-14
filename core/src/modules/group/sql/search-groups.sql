SELECT
	*
FROM devices_groups
WHERE
	(
		@idf IS NULL
		OR (id >= @idf AND id <= @idt)
	)
	AND (@name IS NULL OR name LIKE '%' || @name || '%')
	/* attenzione se non si deve filtrare per device, il campo @devices deve essere NULL */
	AND (
		@devices IS NULL
		OR EXISTS (
			SELECT 1
			FROM json_each('[' || @devices || ']') AS d
			WHERE instr(
				',' || replace(devicesIds, ' ', '') || ',',
				',' || d.value || ','
			) > 0
		)
	)
ORDER BY name, id
/* @pagenumber parte da 1 */
LIMIT @pagesize
OFFSET (@pagenumber - 1) * @pagesize
;
