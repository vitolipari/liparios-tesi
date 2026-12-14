INSERT INTO devices_usages(id, name, description)
VALUES
    ('LAMP', 'Lampada', 'Carico per illuminazione'),
    ('LED_STRIP', 'Striscia LED', 'Striscia LED comandata'),
    ('SOCKET', 'Presa elettrica', 'Presa elettrica comandata'),
    ('FAN', 'Ventola', 'Ventola o sistema di ventilazione comandato'),
    ('VALVE', 'Valvola', 'Valvola o rubinetto comandato'),
    ('PUMP', 'Pompa', 'Pompa comandata'),
    ('IRRIGATION', 'Irrigazione', 'Impianto di irrigazione comandato')
ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    description = excluded.description;
