WITH compatibility(catalog_id, source, type_id, item_order, type_order) AS (
    VALUES
        ('LAMP', 'USAGE', 'SWITCH', 10, 10),
        ('LAMP', 'USAGE', 'METERED_SWITCH', 10, 20),
        ('LAMP', 'USAGE', 'DIMMER', 10, 30),
        ('LAMP', 'USAGE', 'METERED_DIMMER', 10, 40),
        ('LAMP', 'USAGE', 'COLOR_DIMMER', 10, 50),
        ('LAMP', 'USAGE', 'POWER_METER', 10, 60),
        ('LED_STRIP', 'USAGE', 'SWITCH', 20, 10),
        ('LED_STRIP', 'USAGE', 'METERED_SWITCH', 20, 20),
        ('LED_STRIP', 'USAGE', 'DIMMER', 20, 30),
        ('LED_STRIP', 'USAGE', 'METERED_DIMMER', 20, 40),
        ('LED_STRIP', 'USAGE', 'COLOR_DIMMER', 20, 50),
        ('SOCKET', 'USAGE', 'SWITCH', 30, 10),
        ('SOCKET', 'USAGE', 'METERED_SWITCH', 30, 20),
        ('SOCKET', 'USAGE', 'POWER_METER', 30, 30),
        ('FAN', 'USAGE', 'SWITCH', 40, 10),
        ('FAN', 'USAGE', 'METERED_SWITCH', 40, 20),
        ('VALVE', 'USAGE', 'SWITCH', 50, 10),
        ('VALVE', 'USAGE', 'METERED_SWITCH', 50, 20),
        ('PUMP', 'USAGE', 'SWITCH', 60, 10),
        ('PUMP', 'USAGE', 'METERED_SWITCH', 60, 20),
        ('IRRIGATION', 'USAGE', 'SWITCH', 70, 10),
        ('IRRIGATION', 'USAGE', 'METERED_SWITCH', 70, 20),
        ('CURTAIN', 'TYPE', 'CURTAIN', 100, 10),
        ('CURTAIN', 'TYPE', 'METERED_CURTAIN', 100, 20),
        ('CURTAIN', 'TYPE', 'RELAY_CURTAIN', 100, 30),
        ('CURTAIN', 'TYPE', 'METERED_RELAY_CURTAIN', 100, 40),
        ('MOTORIZED_CANOPY', 'TYPE', 'MOTORIZED_CANOPY', 105, 10),
        ('MOTORIZED_CANOPY', 'TYPE', 'MOTORIZED_DYNAMIC_CANOPY', 105, 20),
        ('GATE', 'TYPE', 'GATE', 110, 10),
        ('DOOR', 'TYPE', 'DOOR', 120, 10),
        ('TV', 'TYPE', 'TV', 130, 10),
        ('AIR_CONDITIONER', 'TYPE', 'AIR_CONDITIONER', 140, 10),
        ('AIR_CONDITIONER', 'TYPE', 'SENSING_AIR_CONDITIONER', 140, 20),
        ('THERMOSTAT', 'TYPE', 'THERMOSTAT', 150, 10),
        ('HEADPHONES', 'TYPE', 'HEADPHONES', 160, 10),
        ('SPEAKER', 'TYPE', 'SPEAKER', 170, 10),
        ('GAME_CONSOLE', 'TYPE', 'GAME_CONSOLE', 180, 10),
        ('PRINTER', 'TYPE', 'PRINTER', 190, 10),
        ('THREE_D_PRINTER', 'TYPE', 'THREE_D_PRINTER', 200, 10),
        ('MOVEMENT_SENSOR', 'TYPE', 'MOVEMENT_SENSOR', 210, 10),
        ('MOVEMENT_SENSOR', 'TYPE', 'MOVEMENT_SENSOR_SWITCH', 210, 20),
        ('TEMPERATURE_HUMIDITY_SENSOR', 'TYPE', 'TEMPERATURE_HUMIDITY_SENSOR', 220, 10),
        ('LIGHT_SENSOR', 'TYPE', 'LIGHT_SENSOR', 230, 10),
        ('LIGHT_SENSOR', 'TYPE', 'LIGHT_SENSOR_SWITCH', 230, 20),
        ('WATER_LEVEL_SENSOR', 'TYPE', 'WATER_LEVEL_SENSOR', 240, 10),
        ('FIRE_SENSOR', 'TYPE', 'FIRE_SENSOR', 250, 10),
        ('ENERGY_METER', 'TYPE', 'ENERGY_METER', 260, 10),
        ('ENERGY_METER', 'TYPE', 'POWER_METER', 260, 20),
        ('SOLAR_SYSTEM_MONITOR', 'TYPE', 'SOLAR_SYSTEM_MONITOR', 270, 10),
        ('CAR', 'TYPE', 'CAR', 280, 10),
        ('ELECTRIC_CAR', 'TYPE', 'ELECTRIC_CAR', 290, 10),
        ('MOTORCYCLE', 'TYPE', 'MOTORCYCLE', 300, 10),
        ('ELECTRIC_SCOOTER', 'TYPE', 'ELECTRIC_SCOOTER', 310, 10),
        ('ELECTRIC_BICYCLE', 'TYPE', 'ELECTRIC_BICYCLE', 320, 10),
        ('GPS_TAG', 'TYPE', 'GPS_TAG', 330, 10),
        ('SMART_WATCH', 'TYPE', 'SMART_WATCH', 340, 10),
        ('BINARY_STATE_SENSOR', 'TYPE', 'BINARY_STATE_SENSOR', 350, 10),
        ('ROBOT_VACUUM', 'TYPE', 'ROBOT_VACUUM', 360, 10)
)
SELECT
    compatibility.catalog_id AS catalogId,
    CASE compatibility.source
        WHEN 'USAGE' THEN usage.name
        ELSE catalog_type.name
    END AS name,
    catalog_icon.svg AS svgIcon,
    catalog_icon.emoj AS emojIcon,
    catalog_icon.img AS imgIcon,
    CASE compatibility.source
        WHEN 'USAGE' THEN usage.description
        ELSE catalog_type.description
    END AS description,
    compatibility.source,
    CASE compatibility.source WHEN 'USAGE' THEN compatibility.catalog_id ELSE NULL END AS usage,
    compatibility.type_id AS compatibleType
FROM compatibility
JOIN devices_types compatible_type ON compatible_type.id = compatibility.type_id
LEFT JOIN devices_usages usage
    ON compatibility.source = 'USAGE' AND usage.id = compatibility.catalog_id
LEFT JOIN devices_types catalog_type
    ON compatibility.source = 'TYPE' AND catalog_type.id = compatibility.catalog_id
LEFT JOIN devices_catalog_icons catalog_icon
    ON catalog_icon.name = compatibility.catalog_id
WHERE
    (compatibility.source = 'USAGE' AND usage.id IS NOT NULL)
    OR (compatibility.source = 'TYPE' AND catalog_type.id IS NOT NULL)
ORDER BY compatibility.item_order, compatibility.type_order;
