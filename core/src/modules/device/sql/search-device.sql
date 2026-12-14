/*
 * Ricerca dei dispositivi: stessa riga di get-device-list.sql (tipo, categoria,
 * zone e canali già risolti), filtrata e paginata.
 * Ogni filtro con valore NULL non si applica; i filtri a lista ricevono i
 * valori separati da virgola. @catalogUsages e @catalogTypes li ricava il
 * service dal catalogo a partire da @catalogItemIds.
 * Niente commenti con il doppio trattino: loadQuery porta la query su una
 * sola riga e il commento si mangerebbe tutto il resto.
 */
SELECT
    d.id,
    COALESCE(d.name, hardware.external_id) AS name,
    d.description,
    d.type AS functionalType,
    d.usage,
    d.on_map AS onMap,

    hardware.family,
    hardware.integration,
    hardware.external_id AS externalId,
    hardware.mac,
    hardware.model,
    hardware.generation,
    hardware.last_known_address AS ip,
    hardware.firmware,
    hardware.product_name AS productName,
    hardware.host_name AS hostName,

    device_type.id AS typeId,
    device_type.name AS typeName,
    device_type.description AS typeDescription,
    device_type.category AS typeCategory,

    category.id AS categoryId,
    category.name AS categoryName,
    category.description AS categoryDescription,

    matter.mode AS matterMode,
    matter.fabric_id AS matterFabricId,
    matter.node_id AS matterNodeId,
    matter.endpoint_ids_json AS matterEndpointIdsJson,
    matter.bridge_endpoint_ids_json AS matterBridgeEndpointIdsJson,

	(
        SELECT json_group_array(json_object(
            'id', zone.id,
            'name', zone.name,
            /* niente foto della stanza: pesa MB, finirebbe in ogni dispositivo e messaggio WebSocket; la PWA la legge da /rooms */
            'device_list', COALESCE(zone.device_list, ''),
            'on_map', zone.on_map
        ))
        FROM (
            SELECT *
            FROM zones
            WHERE instr(
                ',' || REPLACE(COALESCE(device_list, ''), ' ', '') || ',',
                ',' || d.id || ','
            ) > 0
            ORDER BY id
        ) zone
    ) AS zonesJson,

    (
        SELECT json_group_array(json_object(
            'position', channel.position,
            'channelKey', channel.channel_key,
            'kind', channel.kind,
            'valueType', channel.value_type,
            'unit', channel.unit,
            'readable', json(CASE WHEN channel.readable = 1 THEN 'true' ELSE 'false' END),
            'vendorComponent', channel.vendor_component,
            'vendorProperty', channel.vendor_property,
            'minValueJson', channel.min_value_json,
            'maxValueJson', channel.max_value_json
        ))
        FROM (
            SELECT *
            FROM device_channels
            WHERE device = d.id
            ORDER BY position
        ) channel
    ) AS channelsJson

FROM devices d

INNER JOIN device_hardware_bindings binding
    ON binding.device = d.id

INNER JOIN device_hardware hardware
    ON hardware.id = binding.hardware

LEFT JOIN devices_types device_type
    ON device_type.id = UPPER(TRIM(d.type))

LEFT JOIN category_devices category
    ON category.id = device_type.category

LEFT JOIN device_matter matter
    ON matter.device = d.id

WHERE

	(
		@ids IS NULL
		OR d.id IN (
			SELECT value FROM json_each('[' || @ids || ']')
		)
	)

	AND
	(
		@ips IS NULL
		OR instr(
			',' || @ips || ',',
			',' || hardware.last_known_address || ','
		) > 0
	)

	AND
	(
		@macs IS NULL
		OR instr(
			',' || upper(@macs) || ',',
			',' || upper(hardware.mac) || ','
		) > 0
	)

	AND
	(
		@zones IS NULL
		OR EXISTS (
			SELECT 1
			FROM zones z
			WHERE
				z.id IN (
					SELECT value FROM json_each('[' || @zones || ']')
				)
				AND instr(
					',' || replace(COALESCE(z.device_list, ''), ' ', '') || ',',
					',' || d.id || ','
				) > 0
		)
	)

	AND
	(
		@channels IS NULL
		OR EXISTS (
			SELECT 1
			FROM device_channels channel
			WHERE
				channel.device = d.id
				AND instr(
					',' || @channels || ',',
					',' || channel.channel_key || ','
				) > 0
		)
	)

	AND
	(
		@types IS NULL
		OR instr(
			',' || upper(@types) || ',',
			',' || device_type.id || ','
		) > 0
	)

	AND
	(
		@categories IS NULL
		OR instr(
			',' || upper(@categories) || ',',
			',' || category.id || ','
		) > 0
	)

	AND
	(
		@usages IS NULL
		OR instr(
			',' || upper(@usages) || ',',
			',' || upper(trim(d.usage)) || ','
		) > 0
	)

	/* voce di catalogo: per uso se il dispositivo lo indica, altrimenti per tipo */
	AND
	(
		@catalogItemIds IS NULL
		OR instr(
			',' || COALESCE(@catalogUsages, '') || ',',
			',' || upper(trim(d.usage)) || ','
		) > 0
		OR (
			COALESCE(trim(d.usage), '') = ''
			AND instr(
				',' || COALESCE(@catalogTypes, '') || ',',
				',' || device_type.id || ','
			) > 0
		)
	)

	AND
	(
		@name IS NULL OR COALESCE(d.name, hardware.external_id) LIKE '%' || @name || '%'
	)

	AND
	(
		@family IS NULL OR hardware.family LIKE '%' || @family || '%'
	)

	AND
	(
		@model IS NULL OR hardware.model LIKE '%' || @model || '%'
	)

	AND
	(
		@description IS NULL OR d.description LIKE '%' || @description || '%'
	)

	AND
	(
		@firmware IS NULL OR hardware.firmware LIKE '%' || @firmware || '%'
	)

	AND
	(
		@productName IS NULL OR hardware.product_name LIKE '%' || @productName || '%'
	)

	AND
	(
		@hostName IS NULL OR hardware.host_name LIKE '%' || @hostName || '%'
	)

	/* @matter: NATIVE o BRIDGED */
	AND
	(
		@matter IS NULL OR matter.mode = upper(@matter)
	)

ORDER BY d.name, d.id
/* @pageNumber parte da 1 */
LIMIT @pageSize
OFFSET (@pageNumber - 1) * @pageSize
;
