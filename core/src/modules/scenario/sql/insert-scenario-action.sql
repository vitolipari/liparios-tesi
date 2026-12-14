/* @scenario: id dello scenario; NULL per lo scenario inserito nella stessa transazione, come in
   insert-scenario-trigger.sql */
INSERT INTO scenario_actions (scenario, channel, action)
VALUES (
	COALESCE(@scenario, (SELECT seq FROM sqlite_sequence WHERE name = 'scenarios')),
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
	@action
);
