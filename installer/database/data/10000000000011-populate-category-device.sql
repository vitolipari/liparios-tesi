INSERT INTO category_devices(id, name, description)
VALUES
    ('ACTUATOR', 'Attuatore', 'Riceve comandi e modifica lo stato del dispositivo o dell ambiente'),
    ('SENSOR', 'Sensore', 'Produce misure o eventi osservati senza comandi funzionali'),
    ('SENSOR_ACTUATOR', 'Sensore e attuatore', 'Produce misure e riceve comandi funzionali')
ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    description = excluded.description;
