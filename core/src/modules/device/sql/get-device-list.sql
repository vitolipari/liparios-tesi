/*
 * Elenco dei dispositivi: una riga per dispositivo, con tipo, categoria e
 * zona già risolti; i canali, ordinati per posizione, arrivano come array JSON.
 * Filtri facoltativi: id del dispositivo logico e identificativo fisico
 * dell'hardware; con entrambi NULL restituisce tutti i dispositivi.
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

WHERE (@id IS NULL OR d.id = @id)
    AND (@externalId IS NULL OR hardware.external_id = @externalId)

ORDER BY d.id;
