CREATE TABLE IF NOT EXISTS waste_collection_schedule (
    day TEXT PRIMARY KEY
        CHECK(day IN (
            'MONDAY',
            'TUESDAY',
            'WEDNESDAY',
            'THURSDAY',
            'FRIDAY',
            'SATURDAY',
            'SUNDAY'
        )),
    material TEXT NOT NULL
        CHECK(material IN (
            'UMIDO',
            'CARTA E CARTONE',
            'VETRO',
            'SECCO',
            'PLASTICA E ALLUMINIO'
        )),
    updated_at TEXT NOT NULL
);
