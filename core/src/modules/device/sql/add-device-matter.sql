/*
 * Associazione Matter di un dispositivo logico, inserita o aggiornata.
 * Il dispositivo si indica con @device oppure, se NULL, con l'identita del
 * binding (@integration, @externalId, @component), cosi la riga puo entrare
 * nella stessa transazione che salva il dispositivo.
 * Un'associazione NATIVE resta NATIVE; i campi NULL non sovrascrivono quelli
 * gia salvati.
 */
INSERT INTO device_matter(
    device,
    mode,
    fabric_id,
    node_id,
    endpoint_ids_json,
    bridge_endpoint_ids_json,
    created_at,
    updated_at
)
VALUES(
    COALESCE(
        @device,
        (
            SELECT binding.device
            FROM device_hardware_bindings binding
            INNER JOIN device_hardware hardware
                ON hardware.id = binding.hardware
            WHERE hardware.integration = @integration
              AND hardware.external_id = @externalId
              AND COALESCE(binding.component, '') = COALESCE(@component, '')
        )
    ),
    @mode,
    @fabricId,
    @nodeId,
    COALESCE(@endpointIdsJson, '[]'),
    COALESCE(@bridgeEndpointIdsJson, '[]'),
    @createdAt,
    @updatedAt
)
ON CONFLICT(device) DO UPDATE SET
    mode = CASE WHEN device_matter.mode = 'NATIVE' THEN 'NATIVE' ELSE excluded.mode END,
    fabric_id = COALESCE(@fabricId, device_matter.fabric_id),
    node_id = COALESCE(@nodeId, device_matter.node_id),
    endpoint_ids_json = COALESCE(@endpointIdsJson, device_matter.endpoint_ids_json),
    bridge_endpoint_ids_json = COALESCE(@bridgeEndpointIdsJson, device_matter.bridge_endpoint_ids_json),
    updated_at = excluded.updated_at;
