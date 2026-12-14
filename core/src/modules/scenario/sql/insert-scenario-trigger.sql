/* @scenario: id dello scenario; NULL per lo scenario inserito nella stessa transazione, che ha l'ultimo id
   assegnato da AUTOINCREMENT alla tabella scenarios (sqlite_sequence) */
INSERT INTO scenario_triggers (scenario, channel, event_value_from, event_value_to, event_value_at)
VALUES (
	COALESCE(
		@scenario,
		(
			SELECT
				seq
			FROM sqlite_sequence
			WHERE name = 'scenarios'
		)
	),
	(
		select
			ch.id
		from device_channels ch
		left join devices d
			on ch.device = d.id
		where
			ch.channel_key = @channel
			and d.id = @device
	),
	@event_value_from,
	@event_value_to,
	@event_value_at
);
