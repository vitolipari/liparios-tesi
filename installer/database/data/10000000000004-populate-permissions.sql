INSERT INTO permissions( name, description )
VALUES

    ('INVITE_USER', 'invitare utente'),
    ('READ_POWER', 'monitorare consumo elettrico'),
    ('READ_POWER_PRODUCTION', 'monitorare produzione elettrica'),
    ('REMOTE_ACCESS', 'accesso da remoto'),
    ('COMMAND_NIGHT_LIGHTS', 'comando luci notturne'),
    ('ACCESS_DASHBOARD', 'accesso alla dashboard'),
    ('READ_WATER_LEVEL', 'leggere il livello dell''acqua nella cisterna'),
    ('GIVE_AUTHORIZATIONS', 'permesso di concedere un set di autorizzazioni ad un utente a cui mancano'),
    ('ACCESS_PROFILE_PAGE', 'acceddere alla pagina del proprio profilo'),
    ('READ_PROFILE', 'leggere i dati del proprio profilo'),

    ('EDIT_PROFILE', 'cambiare i dati della propria utenza'),
    ('DELETE_PROFILE', 'eliminare i dati della proprio utenza'),
    ('LIST_USERS', 'avere la lista diegli utenti'),
    ('READ_USERS', 'leggere i dati completi di ogni utente che si puo'' vedere nella liasta degli utenti'),
    ('EDIT_USERS', 'modificare i dati pubblici di un utente'),
    ('DELETE_USERS', 'eliminare utenti'),
    ('CHANGE_USER_ROLE', 'cambiare il ruolo diegli utenti'),
    
    ('READ_HOUSE_DEVICES', 'leggere i dispositivi della casa'),
    ('READ_HOUSE_DEVICES_DETAILS', 'leggere i dettagli dei dispositivi della casa'),
    ('COMAND_HOUSE_DEVICES_DETAILS', 'lanciare comandi ai dispositivi della casa'),
    ('EDIT_HOUSE_DEVICES', 'modificare i dispositivi della casa'),
    ('DELETE_HOUSE_DEVICES', 'eliminare i dispositivi della casa'),
    ('ADD_HOUSE_DEVICES', 'aggiungerenuovi i dispositivi della casa'),

    ('READ_NETWORK_DEVICES', 'leggere i dispositivi della rete tramite nmap'),
    ('READ_NETWORK_DEVICES_DETAILS', 'leggere i dettagli dei dispositivi della rete tramite nmap'),

    ('READ_ROOMS', 'avere la lista delle stanze'),
    ('READ_ROOM', 'leggere i dettagli di una stanza'),
    ('CREATE_ROOMS', 'creare una nuova stanza'),
    ('EDIT_ROOM', 'modificare una stanza'),
    ('DELETE_ROOM', 'eliminare una stanza'),

    ('READ_GROUPS', 'avere la lista dei gruppi di dispositivi'),
    ('READ_GROUP', 'leggere i dettagli di un gruppo di dispositivi'),
    ('CREATE_GROUPS', 'creare un nuovo gruppo di dispositivi'),
    ('EDIT_GROUP', 'modificare un gruppo di dispositivi'),
    ('DELETE_GROUP', 'eliminare un gruppo di dispositivi'),

    ('READ_TIMERS', 'cercare e leggere la lista di timer'),
    ('READ_TIMER', 'leggere i dettagli di un timer'),
    ('CREATE_TIMER', 'creare timer'),
    ('EDIT_TIMER', 'modificare timer esistenti'),
    ('DELETE_TIMER', 'eliminare un timer'),
    ('DELETE_TIMERS', 'eliminazione multipla di timer'),

    ('READ_SCENARIOS', 'cercare e leggere la lista degli scenari'),
    ('READ_SCENARIO', 'leggere i dettagli di uno scenario'),
    ('CREATE_SCENARIO', 'creare scenari'),
    ('EDIT_SCENARIO', 'modificare scenari esistenti'),
    ('DELETE_SCENARIO', 'eliminare uno o più scenari')

;
