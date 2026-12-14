/* @id: id del dispositivo; @rooms: array JSON di id delle stanze in cui entra.
   Si esegue dopo delete-devices-rooms.sql, quindi il dispositivo non è già nella lista.
   CAST: better-sqlite3 passa i numeri come REAL e senza il cast nella lista finirebbe 5.0.
   trim toglie la virgola in testa quando la lista era vuota */
UPDATE zones
SET device_list = trim(COALESCE(device_list, '') || ',' || CAST(@id AS INTEGER), ',')
WHERE id IN (SELECT value FROM json_each(@rooms))
;
