/* @ids: array JSON di id degli scenari, per esempio '[1,2,3]' */
DELETE FROM scenario_triggers
WHERE scenario IN (SELECT value FROM json_each(@ids));
