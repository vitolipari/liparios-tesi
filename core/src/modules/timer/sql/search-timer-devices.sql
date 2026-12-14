/* dispositivi associati al timer con canale e azioni (inizio, fine): una riga per associazione, anche se ripetuta su più slot */
SELECT DISTINCT
	deta.device,
	deta.mapping,
	eta.payload_in,
	eta.payload_out
FROM device_event_timer_action deta
JOIN events_timers_actions eta
	ON eta.id = deta.action
JOIN events_timers et
	ON et.id = eta.event_timer
WHERE et.timer = @timer
;
