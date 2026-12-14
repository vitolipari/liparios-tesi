/* @ids: array JSON di id dei dispositivi; elimina il loro hardware, se non lo usa un dispositivo che resta
   (un hardware con più componenti può avere più dispositivi). Va eseguita prima di delete-devices.sql,
   finché i binding ci sono ancora; i binding dell'hardware eliminato spariscono in cascata */
DELETE FROM device_hardware
WHERE id IN (
	SELECT hardware
	FROM device_hardware_bindings
	WHERE device IN (SELECT value FROM json_each(@ids))
)
AND id NOT IN (
	SELECT hardware
	FROM device_hardware_bindings
	WHERE device NOT IN (SELECT value FROM json_each(@ids))
);
