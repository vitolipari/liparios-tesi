import {readFromDbByFile} from "../../services/database";

const USER_SQL_ROOT: string = './src/modules/timer/sql';

export const INSERT_TIMER_SQL: string =                 `${USER_SQL_ROOT}/new-timer.sql`;
export const INSERT_EVENT_TIMER_SQL: string =           `${USER_SQL_ROOT}/new-events-timer.sql`;
export const SEARCH_EVENT_TIMER: string =               `${USER_SQL_ROOT}/`;
export const SEARCH_EVENT_TIMER_ACTION: string =        `${USER_SQL_ROOT}/`;
export const SEARCH_DEVICE_EVENT_TIMER_ACTION: string = `${USER_SQL_ROOT}/`;
export const SEARCH_ACTION: string =                    `${USER_SQL_ROOT}/`;
// export const SELECT_ALL_TIMERS_SQL: string = `${USER_SQL_ROOT}/get-all-rooms.sql`;
export const SEARCH_TIMERS_SQL: string = `${USER_SQL_ROOT}/search-timers.sql`;
export const UPDATE_TIMER_SQL: string = `${USER_SQL_ROOT}/update-timer.sql`;
// export const DELETE_TIMER_SQL: string = `${USER_SQL_ROOT}/delete-room.sql`;
export const DELETE_TIMERS_SQL: string = `${USER_SQL_ROOT}/delete-timers.sql`;
export const DELETE_EVENTS_TIMERS_SQL: string = `${USER_SQL_ROOT}/delete-events-timers.sql`;
export const SEARCH_TIMER_SLOTS_SQL: string = `${USER_SQL_ROOT}/search-timer-slots.sql`;
export const DELETE_TIMERS_DEVICES_SQL: string = `${USER_SQL_ROOT}/delete-timers-devices.sql`;
export const DELETE_TIMERS_ACTIONS_SQL: string = `${USER_SQL_ROOT}/delete-timers-actions.sql`;
export const INSERT_TIMER_ACTIONS_SQL: string = `${USER_SQL_ROOT}/new-timer-actions.sql`;
export const INSERT_TIMER_DEVICE_SQL: string = `${USER_SQL_ROOT}/new-timer-device.sql`;
export const SEARCH_EXISTING_DEVICES_SQL: string = `${USER_SQL_ROOT}/search-existing-devices.sql`;
export const SEARCH_TIMER_AGENDA_SQL: string = `${USER_SQL_ROOT}/search-timer-agenda.sql`;
export const SEARCH_TIMER_DEVICES_SQL: string = `${USER_SQL_ROOT}/search-timer-devices.sql`;
