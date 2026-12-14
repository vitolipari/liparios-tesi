INSERT INTO device_hardware(
					family,
					integration,
					external_id,
					mac,
					model,
					generation,
					last_known_address,
					firmware,
					product_name,
					host_name,
					created_at,
					updated_at
				)
				VALUES(
					@family,
					@integration,
					@externalId,
					@mac,
					@model,
					@generation,
					@lastKnownAddress,
					@firmware,
					@productName,
					@hostName,
					@createdAt,
					@updatedAt
				)
				ON CONFLICT(integration, external_id) DO UPDATE SET
					family = excluded.family,
					mac = COALESCE(excluded.mac, device_hardware.mac),
					model = COALESCE(excluded.model, device_hardware.model),
					generation = COALESCE(
						excluded.generation,
						device_hardware.generation
					),
					last_known_address = COALESCE(
						excluded.last_known_address,
						device_hardware.last_known_address
					),
					firmware = COALESCE(
						excluded.firmware,
						device_hardware.firmware
					),
					product_name = COALESCE(
						excluded.product_name,
						device_hardware.product_name
					),
					host_name = COALESCE(
						excluded.host_name,
						device_hardware.host_name
					),
					updated_at = excluded.updated_at
