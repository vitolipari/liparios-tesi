INSERT INTO storical_device_data(
	device,
	timestamp,
	channel,
	value,
	timer,
	scenario,
	origin,
	action
)
SELECT
	channel.device,
	@timestamp,
	channel.id,
	@value,
	@timer,
	@scenario,
	@origin,
	@action
FROM device_channels channel
WHERE channel.device = @device
  AND channel.channel_key = @channelKey
