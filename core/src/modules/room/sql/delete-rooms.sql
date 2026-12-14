/* @ids: array JSON di id, per esempio '[1,2,3]' */
delete from zones
where
	id in (select value from json_each(@ids))
;
