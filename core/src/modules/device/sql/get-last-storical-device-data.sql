SELECT
	channel.device AS device,
	channel.channel_key AS channelKey,
	data.value AS value,
	data.timestamp AS timestamp,
	data.timer AS timer,
	data.scenario AS scenario,
	data.origin AS origin,
	data.action AS action
FROM device_channels channel
INNER JOIN storical_device_data data
	ON data.id = (
		SELECT last.id
		FROM storical_device_data last
		WHERE last.channel = channel.id
		ORDER BY last.timestamp DESC, last.id DESC
		LIMIT 1
	)
ORDER BY channel.device, channel.position
