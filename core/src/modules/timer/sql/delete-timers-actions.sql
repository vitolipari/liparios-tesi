/* @ids: array JSON di id dei timer; toglie le azioni dei loro slot */
DELETE FROM events_timers_actions
WHERE event_timer IN (
	SELECT id
	FROM events_timers
	WHERE timer IN (SELECT value FROM json_each(@ids))
);
