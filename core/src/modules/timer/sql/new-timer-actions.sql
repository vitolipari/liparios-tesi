/* replica la coppia di azioni (inizio, fine) su ogni slot del timer */
INSERT INTO events_timers_actions ( event_timer, payload_in, payload_out )
SELECT
	id,
	@payload_in,
	@payload_out
FROM events_timers
WHERE timer = @timer
;
