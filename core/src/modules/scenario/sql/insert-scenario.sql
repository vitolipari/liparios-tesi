INSERT INTO scenarios (name, enabled, description, is_immediate, weeks, is_holidays, begin_time, end_time)
VALUES (
	@name,
	@enabled,
	@description,
	@is_immediate,
	@weeks,
	@is_holidays,
	@begin_time,
	@end_time
);
