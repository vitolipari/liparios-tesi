INSERT INTO device_hardware_bindings(
					device,
					hardware,
					component,
					created_at,
					updated_at
					)
					SELECT
						last_insert_rowid(),
						(
							SELECT id
							FROM device_hardware
							WHERE integration = @integration
							  AND external_id = @externalId
						),
						@component,
						@createdAt,
						@updatedAt
