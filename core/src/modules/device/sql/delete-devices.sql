/* @ids: array JSON di id dei dispositivi da eliminare. Con le chiavi esterne attive spariscono in cascata
   canali, binding, associazione Matter e, dai canali, eventi e azioni degli scenari (gli scenari restano).
   Lo storico dei canali resta: storical_device_data non ha chiavi esterne */
DELETE FROM devices
WHERE id IN (SELECT value FROM json_each(@ids));
