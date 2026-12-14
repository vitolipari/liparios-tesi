/* @ids: array JSON di id degli scenari, per esempio '[1,2,3]' */
DELETE FROM scenarios
WHERE id IN (SELECT value FROM json_each(@ids));
