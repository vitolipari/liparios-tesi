/* @ids: array JSON di id dei timer; toglie i dispositivi associati alle azioni dei loro slot */
DELETE FROM device_event_timer_action
WHERE action IN (
	SELECT eta.id
	FROM events_timers_actions eta
	JOIN events_timers et
		ON et.id = eta.event_timer
	WHERE et.timer IN (SELECT value FROM json_each(@ids))
);
