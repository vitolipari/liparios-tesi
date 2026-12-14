INSERT INTO timers (name, weeks, begin, finish, payload, exclusions, is_holidays, enabled )
VALUES (
	@name,
	@weeks,
	@begin,
	@finish,
	@payload,
	@exclusions,
	@is_holidays,
	0
);
