/* @ids: array JSON di id dei timer, per esempio '[1,2,3]' */
DELETE FROM timers
WHERE id IN (SELECT value FROM json_each(@ids));
