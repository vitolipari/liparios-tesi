// evento di uno scenario: canale e valori; la PWA indica il canale con device e name (chiave del canale nel
// DeviceType), il Core ne ricava l'id di device_channels. Un valore assente è null
import {DeviceType} from "../device/device.model";

export type ScenarioTriggerType = {
	id: number;
	device: DeviceType,
	channel: {id: number; name: string;};
	eventValueFrom: string | null;
	eventValueUpTo: string | null;
	eventValueAt: string | null;
	unit: string | null;
	// tipo del valore del canale (BOOLEAN, NUMBER, STRING): il motore confronta come booleani gli eventi dei canali BOOLEAN
	valueType: string;
}



// azione di uno scenario: comando (POWER:ON, SET:50, ...) sul canale del dispositivo; la PWA indica il canale con name
// (chiave del canale nel DeviceType), il Core ne ricava l'id di device_channels
export type ScenarioDeviceAction = {
	id: number;
	device: DeviceType,
	channel: {id: number; name: string; };
	action: string;
	unit: string;
	// tipo del valore del canale (BOOLEAN, NUMBER, STRING): la PWA ne ricava il controllo da mostrare in modifica
	valueType?: string;
}

// orario e giorni (Vito, 19/11): weekDays con indice 0 = lunedì come nei timer, isHolidays vale anche nei festivi,
// beginTime compreso ed endTime escluso in HH:MM ('24:00' è la fine della giornata)
export type ScenarioType = {
	isHolidays: boolean;
	weekDays: boolean[];
	endTime: string;
	beginTime: string;
	id: number;
    name: string;
    description: string;
    enabled: boolean;
	isImmediate: boolean;
	triggers: ScenarioTriggerType[];
	actions: ScenarioDeviceAction[];
}


// riga di search-scenarios.sql: scenario con un evento e un'azione; id e dispositivo di evento e azione sono null
// se lo scenario non ne ha
export type ScenarioEntity = {
	id: number;
	name: string;
	enabled: number;
	description: string | null;
	is_immediate: number;
	weeks: number;
	is_holidays: number;
	begin_time: string;
	end_time: string;
	trigger_id: number | null;
	event_value_from: string;
	event_value_to: string;
	event_value_at: string;
	trigger_channel: number;
	trigger_channel_name: string;
	trigger_kind: string;
	trigger_value_type: string;
	trigger_unit: string;
	action_channel: number;
	action_channel_name: string;
	action_kind: string;
	action_value_type: string;
	action_unit: string;
	trigger_device: number | null;
	trigger_device_name: string;
	action_device: number | null;
	action_device_name: string;
	action_id: number | null;
	action: string;
}

// riga della tabella scenario_triggers: channel è l'id di device_channels, scenario null per uno scenario nuovo
// (insert-scenario-trigger.sql)
export type ScenarioTriggerEntity = {
	id: number;
	scenario: number | null;
	channel: number;
	event_value_from: string | null;
	event_value_to: string | null;
	event_value_at: string | null;
}

// evento letto da search-scenario-triggers.sql, con il dispositivo e la chiave del canale
export type ScenarioTriggerRow = ScenarioTriggerEntity & {
	device: number;
	channel_key: string;
}

// riga della tabella scenario_actions: channel è l'id di device_channels, scenario null per uno scenario nuovo
// (insert-scenario-action.sql)
export type ScenarioActionEntity = {
	id: number;
	scenario: number | null;
	channel: number;
	action: string;
}

// azione letta da search-scenario-actions.sql, con il dispositivo e la chiave del canale
export type ScenarioActionRow = ScenarioActionEntity & {
	device: number;
	channel_key: string;
}

// canale di un dispositivo con il suo id; writable 1 se riceve comandi; value_type BOOLEAN, NUMBER o STRING
// (search-scenario-channels.sql)
export type ScenarioChannelRow = {
	id: number;
	device: number;
	channel_key: string;
	writable: number;
	value_type: string;
}

// righe di eventi e azioni pronte per il salvataggio
export type ScenarioRowsType = {
	triggers: ScenarioTriggerEntity[];
	actions: ScenarioActionEntity[];
}

// filtri della ricerca degli scenari (search-scenarios.sql)
export type ScenarioSearchParamsRequestType = {
	id?: number;
	ids?: number[];
	filter_by_id_range?: number[];
	name?: string;
	enabled?: number;
	pagesize?: number;
	pagenumber?: number;
	deviceTrigger?: number[];
	deviceAction?: number[];
	isImmediate?: number;
}


export type ScenarioRowEntity = {
	id: number;
	name: string;
	enabled?: number;
	description: string;
	is_immediate?: number;
	// maschera dei giorni come weeks dei timer, is_holidays 1 o 0, orario HH:MM
	weeks: number;
	is_holidays: number;
	begin_time: string;
	end_time: string;
};

export type ScenarioTriggerRowEntity = {
	id: number;
	device: number;
	scenario: number;
	event_value_from: string | null;
	event_value_to: string | null;
	event_value_at: string | null;
	channel: string;
}

export type ScenarioActionRowEntity = {
	id: number;
	device: number;
	scenario: number;
	action: string;
	channel: string;
}

export type ScenarioDTOType = {
	"id": number;
	"name": string;
	"description": string;
	"enabled": boolean;
	"isImmediate": boolean;
	"isHolidays": boolean;
	"weekDays": boolean[];
	"beginTime": string;
	"endTime": string;
	"triggers":
		{
			"device": number;
			"valueAt": number | string | boolean | null;
			"valueBy": number | string | boolean | null;
			"valueUpTo": number | string | boolean | null;
			"channel": string;
		}[];
	"actions":
		{
			"device": number;
			"value": number | string | boolean | null;
			"channel": string;
			// secondi prima del comando e prima del ritorno allo stato di prima (Vito, 05/11)
			"delay"?: number | null;
			"duration"?: number | null;
		}[]
};


// stato di un canale prima dello scenario: valore di prima e valore atteso dopo l'azione, in JSON come nello storico
export type ScenarioChannelStateType = {
	deviceID: string;
	channel: string;
	before: unknown;
	set: string | null;
}

// comando che all'uscita dallo scenario riporta un canale allo stato di prima
export type ScenarioRestoreActionType = {
	deviceID: string;
	channel: string;
	action: string;
}




