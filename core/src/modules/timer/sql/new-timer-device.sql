/* lega il dispositivo alle azioni (inizio, fine) di ogni slot del timer */
INSERT INTO device_event_timer_action ( action, device, mapping )
SELECT
	eta.id,
	@device,
	@mapping
FROM events_timers_actions eta
JOIN events_timers et
	ON et.id = eta.event_timer
WHERE et.timer = @timer
	AND eta.payload_in IS @payload_in
	AND eta.payload_out IS @payload_out
;
