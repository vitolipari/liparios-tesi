/* timer abilitati con slot, azioni e dispositivi: righe da cui si costruisce l'agenda del giorno;
   LEFT JOIN per tenere anche gli slot senza azioni, che servono alla regola della mezzanotte */
SELECT
	t.id AS timer,
	t.weeks,
	t.begin,
	t.finish,
	t.exclusions,
	t.is_holidays,
	et.id AS event_timer,
	et.trigger_time,
	et.slot_until,
	eta.payload_in,
	eta.payload_out,
	deta.device,
	deta.mapping
FROM timers t
JOIN events_timers et
	ON et.timer = t.id
LEFT JOIN events_timers_actions eta
	ON eta.event_timer = et.id
LEFT JOIN device_event_timer_action deta
	ON deta.action = eta.id
WHERE t.enabled = 1
ORDER BY
	t.id ASC,
	et.trigger_time ASC,
	deta.device ASC
;
