INSERT INTO devices_catalog_icons(name, label, svg, emoj, img)
VALUES
	('LAMP', 'Lampada', 'icon-325', 'light_bulb', NULL),
	('LED_STRIP', 'Striscia LED', 'icon-66', 'rainbow_flag', NULL),
	('SOCKET', 'Presa elettrica', 'SocketLineDuotone', 'high_voltage', NULL),
	('FAN', 'Ventola', 'fan_04', 'tornado', NULL),
	('VALVE', 'Valvola', 'PipeValve', 'potable_water', NULL),   -- 
	('PUMP', 'Pompa', 'Pumpjack', 'fountain', NULL), -- 
	('IRRIGATION', 'Irrigazione', 'icon-361', 'seedling', NULL),
	('CURTAIN', 'Tapparella', 'icon-367', 'window', NULL),
	('MOTORIZED_CANOPY', 'Tettoia motorizzata', 'icon-593', 'umbrella_on_ground', NULL),
	('GATE', 'Cancello', 'icon-298', 'shinto_shrine', NULL),
	('DOOR', 'Porta', 'Door02', 'door', NULL),
	('TV', 'Smart TV', 'tv', 'television', NULL),
	('AIR_CONDITIONER', 'Climatizzatore', 'icon-119', 'snowflake', NULL),	/* wind_face */
	('THERMOSTAT', 'Termostato', 'icon-407', 'control_knobs', NULL),
	('HEADPHONES', 'Cuffie', 'NULL', 'NULL', NULL),
	('SPEAKER', 'Cassa audio', 'NULL', 'NULL', NULL),
	('GAME_CONSOLE', 'Console da gioco', 'NULL', 'NULL', NULL),
	('PRINTER', 'Stampante', 'NULL', 'NULL', NULL),
	('THREE_D_PRINTER', 'Stampante 3D', 'NULL', 'NULL', NULL),
	('MOVEMENT_SENSOR', 'Sensore di movimento', 'NULL', 'NULL', NULL),
	('TEMPERATURE_HUMIDITY_SENSOR', 'Sensore di temperatura e umidita', 'TemperatureFill', 'thermometer', NULL),
	('LIGHT_SENSOR', 'Sensore di luminosita', 'icon-265', 'night_with_stars', NULL),
	('WATER_LEVEL_SENSOR', 'Sensore di livello dellacqua', 'icon-567', 'level_slider', NULL), -- icon-564
	('FIRE_SENSOR', 'Sensore antincendio', 'icon-304', 'fire', NULL),
	('ENERGY_METER', 'Contatore energetico', 'icon-294', 'pager', NULL),
	('SOLAR_SYSTEM_MONITOR', 'Monitor impianto fotovoltaico', 'NULL', 'sun', NULL),
	('CAR', 'Automobile', 'NULL', 'NULL', NULL),
	('ELECTRIC_CAR', 'Automobile elettrica', 'NULL', 'NULL', NULL),
	('MOTORCYCLE', 'Motocicletta', 'NULL', 'NULL', NULL),
	('ELECTRIC_SCOOTER', 'Monopattino elettrico', 'NULL', 'NULL', NULL),
	('ELECTRIC_BICYCLE', 'Bicicletta elettrica', 'NULL', 'NULL', NULL),
	('GPS_TAG', 'Tag GPS', 'NULL', 'NULL', NULL),
	('SMART_WATCH', 'Smartwatch', 'NULL', 'NULL', NULL),
	('BINARY_STATE_SENSOR', 'Sensore di stato binario', 'icon-535', 'radio_button', NULL),
	('ROBOT_VACUUM', 'Robot aspirapolvere', 'icon-201', 'broom', NULL)
ON CONFLICT(name) DO UPDATE SET
    label = excluded.label,
    svg = excluded.svg,
    emoj = excluded.emoj,
    img = excluded.img;
