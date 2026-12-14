SELECT
    'CATEGORY' AS definitionKind,
    category.id,
    category.name,
    NULL AS category,
    category.description
FROM category_devices category

UNION ALL

SELECT
    'TYPE' AS definitionKind,
    device_type.id,
    device_type.name,
    device_type.category,
    device_type.description
FROM devices_types device_type

UNION ALL

SELECT
    'USAGE' AS definitionKind,
    usage.id,
    usage.name,
    NULL AS category,
    usage.description
FROM devices_usages usage

ORDER BY definitionKind, name COLLATE NOCASE, id;
