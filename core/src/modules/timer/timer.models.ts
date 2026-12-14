import {DeviceType} from "../device/device.model";

export type TimerType = {
	id: number
	name: string;
	dayMinutes: boolean[];
	dayMinutesPack?: string;
	start: Date | number | string;
	end: Date | number | string;
	dateFormat: string;
	weekDays: boolean[];
	avoidDate: Date[] | number[] | string[];
	isHolidays: boolean;
	note?: string;
	enabled: boolean;
};


export type TimerEntity = {
	id: number;
	name: string;
	weeks: number;
	begin: string;
	finish: string;
	payload: string;
	exclusions: string;
	is_holidays: number;
}

export type EventTimerType = {
	id: number;
	"timer": number;
	"trigger_time": string | number | Date;
	"slot_until": string | number | Date;
}


export type EventTimerActionType = {
	id: number;
	event_timer: number;
	payload_in?: any;
	payload_out?: any;
};


export type DeviceEventTimerActionType = {
	id: number;
	action: number;
	device: number;
	mapping?: string | null;
};

// riga della lettura per l'agenda: timer abilitato, slot, azioni e dispositivo (questi ultimi possono mancare)
export type TimerAgendaRowType = {
	timer: number;
	weeks: number;
	begin: string | null;
	finish: string | null;
	exclusions: string | null;
	is_holidays: number;
	event_timer: number;
	trigger_time: string;
	slot_until: string;
	payload_in: string | null;
	payload_out: string | null;
	device: number | null;
	mapping: string | null;
};

// azioni da eseguire in un minuto su un dispositivo (e canale), già risolte per conflitti
export type TimerAgendaEntryType = {
	device: number;
	channel: string | null;
	actions: string[];
	// slot (events_timers.id) di ogni azione, per lo storico dei canali; a parità di azione il primo slot
	slots: Record<string, number>;
};

export type FullTimerType = TimerType & {
	id: number;
	slots: EventTimerType[];
	devices: DeviceType[];
	// TODO EventTimerActionType
	// TODO DeviceEventTimerActionType
};

