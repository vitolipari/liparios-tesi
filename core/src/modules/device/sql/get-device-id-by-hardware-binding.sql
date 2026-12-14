SELECT binding.device AS id
FROM device_hardware_bindings binding
INNER JOIN device_hardware hardware
    ON hardware.id = binding.hardware
WHERE hardware.integration = @integration
  AND hardware.external_id = @externalId
  AND COALESCE(binding.component, '') = COALESCE(@component, '');
