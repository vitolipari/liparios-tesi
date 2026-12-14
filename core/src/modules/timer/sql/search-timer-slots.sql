/* timer e suoi slot: nessuna riga = timer inesistente, slot NULL = timer senza slot */
SELECT
	t.id AS timer,
	et.id AS slot
FROM timers t
LEFT JOIN events_timers et
	ON et.timer = t.id
WHERE t.id = @timer
;
