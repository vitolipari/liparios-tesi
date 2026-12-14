INSERT INTO device_channels(
					device,
					position,
					channel_key,
					kind,
					value_type,
					unit,
					readable,
					writable,
					vendor_component,
					vendor_property,
					min_value_json,
					max_value_json,
					created_at,
					updated_at
				)
				VALUES(
						(
							SELECT binding.device
							FROM device_hardware_bindings binding
							INNER JOIN device_hardware hardware
								ON hardware.id = binding.hardware
							WHERE hardware.integration = @integration
							  AND hardware.external_id = @externalId
							  AND COALESCE(binding.component, '') = COALESCE(@component, '')
						),
					@position,
					@channelKey,
					@kind,
					@valueType,
					@unit,
					@readable,
					@writable,
					@vendorComponent,
					@vendorProperty,
					@minValueJson,
					@maxValueJson,
					@createdAt,
					@updatedAt
				)
