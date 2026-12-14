SELECT
	t.*,
	et.id AS slot_id,
	et.trigger_time,
	et.slot_until
FROM timers t
LEFT JOIN events_timers et
	ON et.timer = t.id
WHERE

	(
		@idf IS NULL
		OR (t.id >= @idf AND t.id <= @idt)
	)
	AND (@name IS NULL OR t.name LIKE '%' || @name || '%')
	AND (@has_holidays IS NULL OR t.is_holidays = @has_holidays)

	/* slot */
	AND (@startat IS NULL OR et.trigger_time = @startat)
	AND (@stopat IS NULL OR et.slot_until = @stopat)


ORDER BY
	t.name ASC,
	et.trigger_time ASC,
	t.id DESC

/* @pageNumber parte da 1 */
LIMIT @pagesize
OFFSET (@pagenumber - 1) * @pagesize
;
