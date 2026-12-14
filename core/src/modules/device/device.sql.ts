/**
 * Percorsi dei file SQL del modulo dispositivi.
 *
 * I percorsi restano relativi alla working directory del processo: il deploy
 * copia i file SQL del Core conservando la struttura `src/...` usata qui, e
 * l'installer verifica la presenza delle query prima di avviare il servizio.
 * Non vanno quindi risolti rispetto alla posizione del bundle.
 */

const DEVICE_SQL_ROOT: string = './src/modules/device/sql';

export const ENSURE_DEVICE_PERSISTENCE_SQL: string =
	`${DEVICE_SQL_ROOT}/ensure-device-persistence.sql`;

export const ADD_DEVICE_SQL: string =
	`${DEVICE_SQL_ROOT}/add-device.sql`;

export const ADD_DEVICE_HARDWARE_SQL: string =
	`${DEVICE_SQL_ROOT}/add-device-hardware.sql`;

export const ADD_DEVICE_HARDWARE_BINDING_SQL: string =
	`${DEVICE_SQL_ROOT}/add-device-hardware-binding.sql`;

export const ADD_DEVICE_CHANNELS_SQL: string =
	`${DEVICE_SQL_ROOT}/add-device-channels.sql`;

export const GET_DEVICE_LIST_SQL: string =
	`${DEVICE_SQL_ROOT}/get-device-list.sql`;

export const GET_DEVICE_ID_BY_HARDWARE_BINDING_SQL: string =
	`${DEVICE_SQL_ROOT}/get-device-id-by-hardware-binding.sql`;

export const GET_DEVICE_TAXONOMY_SQL: string =
	`${DEVICE_SQL_ROOT}/get-device-taxonomy.sql`;

export const GET_DEVICE_CATALOG_SQL: string =
	`${DEVICE_SQL_ROOT}/get-device-catalog.sql`;

export const SEARCH_DEVICE_SQL: string =
	`${DEVICE_SQL_ROOT}/search-device.sql`;

export const ADD_DEVICE_MATTER_SQL: string =
	`${DEVICE_SQL_ROOT}/add-device-matter.sql`;

export const ADD_STORICAL_DEVICE_DATA_SQL: string =
	`${DEVICE_SQL_ROOT}/add-storical-device-data.sql`;

export const GET_LAST_STORICAL_DEVICE_DATA_SQL: string =
	`${DEVICE_SQL_ROOT}/get-last-storical-device-data.sql`;

// eliminazione dei dispositivi: eseguite in una sola transazione, in quest'ordine (eraseDevices)
export const DELETE_DEVICES_TIMERS_SQL: string =
	`${DEVICE_SQL_ROOT}/delete-devices-timers.sql`;

export const DELETE_DEVICES_HARDWARE_SQL: string =
	`${DEVICE_SQL_ROOT}/delete-devices-hardware.sql`;

export const DELETE_DEVICES_ROOMS_SQL: string =
	`${DEVICE_SQL_ROOT}/delete-devices-rooms.sql`;

export const DELETE_DEVICES_GROUPS_SQL: string =
	`${DEVICE_SQL_ROOT}/delete-devices-groups.sql`;

export const DELETE_DEVICES_SQL: string =
	`${DEVICE_SQL_ROOT}/delete-devices.sql`;

// modifica del dispositivo: eseguite in una sola transazione (updateDevice), fra le due
// DELETE_DEVICES_ROOMS_SQL dell'eliminazione, che toglie il dispositivo da tutte le stanze
export const UPDATE_DEVICE_SQL: string =
	`${DEVICE_SQL_ROOT}/update-device.sql`;

export const ADD_DEVICE_ROOMS_SQL: string =
	`${DEVICE_SQL_ROOT}/add-device-rooms.sql`;
