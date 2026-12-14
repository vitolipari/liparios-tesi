/* @ids: array JSON di id dei dispositivi; li toglie dalle azioni degli slot dei timer, che restano
   (device_event_timer_action non ha chiavi esterne, quindi nessuna cascata) */
DELETE FROM device_event_timer_action
WHERE device IN (SELECT value FROM json_each(@ids));
