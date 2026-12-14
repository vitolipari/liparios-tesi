import {DeviceFamilyType} from "../device.model";


export const SHELLY_FULL_FEATURES = [
	'Humidity',
	'MQTT',
	'Input',
	'Shelly',
	'Switch',
	'Sys',
	'Cloud',
	'WiFi',
	'BLE',
	'Matter',
	'Temperature',
	'Light',
	'RGB',
	'Cover',
	'Presence',
	'Illuminance'
] as const;

export type ShellySystemConfig = {
	device: {
		name: string | null;
		mac: string;
		fw_id: string;
		discoverable: boolean;
		eco_mode: boolean;
	};
	location: { tz: string; lat: number; lon: number; };
	debug: {
		level: number;
		file_level: any;
		mqtt: any;
		websocket: any;
		udp: any;
	};
	ui_data: {};
	rpc_udp: { dst_addr: string | null; listen_port: string | null };
	sntp: { server: string; };
	cfg_rev: number;
}

export type ShellySystemStatus = {
	mac: string;
	restart_required: boolean;
	time: string | number | Date;
	unixtime: number;
	uptime: number;
	ram_size: number;
	ram_free: number;
	fs_size: number;
	fs_free: number;
	cfg_rev: number;
	kvs_rev: number;
	schedule_rev: number;
	webhook_rev: number;
	available_updates: { stable: any };
	reset_reason: number
}

export type ShellyWifiConfig = {
	ap: {
		ssid: string;
		is_open: boolean;
		enable: boolean;
		range_extender: any;
	};
	sta: {
		ssid: string;
		is_open: boolean;
		enable: boolean;
		ipv4mode: string;
		ip: any;
		netmask: any;
		gw: any;
		nameserver: any;
	};
	sta1: {
		ssid: string | null;
		is_open: boolean;
		enable: boolean;
		ipv4mode: string | null;
		ip: any;
		netmask: any;
		gw: any;
		nameserver: any;
	};
	roam: { rssi_thr: number; interval: number }
}

export type ShellyWifiStatus = {
	sta_ip: string;
	status: string;
	ssid: string;
	rssi: number;
}

export type ShellyCloudConfig = { enable: boolean; server: string; }

export type ShellyCloudStatus = { connected: boolean; }

export type ShellyComponentSnapshot = Record<string, unknown> | null;

export type ShellyConfigSnapshot = {
	Humidity: ShellyComponentSnapshot;
	MQTT: ShellyMqttConfig | null;
	Input: ShellyComponentSnapshot;
	Shelly: Record<string, unknown>;
	Switch: ShellyComponentSnapshot;
	Sys: ShellySystemConfig | null;
	Cloud: ShellyCloudConfig | null;
	WiFi: ShellyWifiConfig | null;
	BLE: ShellyComponentSnapshot;
	Matter: ShellyComponentSnapshot;
	Temperature: ShellyComponentSnapshot;
	Light: ShellyComponentSnapshot;
	RGB: ShellyComponentSnapshot;
	Cover: ShellyComponentSnapshot;
	Presence: ShellyComponentSnapshot;
	Illuminance: ShellyComponentSnapshot;
};

export type ShellyStatusSnapshot = {
	Humidity: ShellyComponentSnapshot;
	MQTT: ShellyMqttStatus | null;
	Input: ShellyComponentSnapshot;
	Shelly: Record<string, unknown>;
	Switch: ShellyComponentSnapshot;
	Sys: ShellySystemStatus | null;
	Cloud: ShellyCloudStatus | null;
	WiFi: ShellyWifiStatus | null;
	BLE: ShellyComponentSnapshot;
	Matter: ShellyComponentSnapshot;
	Temperature: ShellyComponentSnapshot;
	Light: ShellyComponentSnapshot;
	RGB: ShellyComponentSnapshot;
	Cover: ShellyComponentSnapshot;
	Presence: ShellyComponentSnapshot;
	Illuminance: ShellyComponentSnapshot;
};

export type ShellyFamilyType = DeviceFamilyType & {
	id: number | string;
	name: string;
	gen: string | number;
	config: ShellyConfigSnapshot;
	status: ShellyStatusSnapshot;
}



export type ShellyMqttConfig = {
	enable: boolean;
	server: string | null;
	client_id?: string | null;
	user: string | null;
	ssl_ca: string | null;
	topic_prefix: string | null;
	rpc_ntf: boolean;
	status_ntf: boolean;
	use_client_cert: boolean;
	enable_rpc: boolean;
	enable_control: boolean;
};

export type ShellyMqttStatus = {
	connected: boolean;
};

export type ShellyMqttConfigUpdate = ShellyMqttConfig & {
	pass: string;
};

export type ShellyMqttSetConfigResult = {
	restart_required: boolean;
};

export type ShellyDeviceIdentity = {
	name: string | null;
	id: string | null;
	mac: string;
	model: string | null;
	type: string | null;
	app: string | null;
	generation: number;
	firmware: string | null;
};

export const SHELLY_GEN1_PRODUCT_NAMES: Record<string, string> = {
	"SHSW-1": "Shelly 1",
	"SHSW-PM": "Shelly 1PM",
	"SHSW-21": "Shelly 2",
	"SHSW-25": "Shelly 2.5",
	"SHEM": "Shelly EM",
	"SHEM-3": "Shelly 3EM",
	"SHDM-1": "Shelly Dimmer",
	"SHPLG-S": "Shelly Plug S",
	"SHRGBW2": "Shelly RGBW2",
	"SHHT-1": "Shelly H&T",
};

// Gen1: /shelly non restituisce l'id, che di fabbrica è <prefisso del modello>-<MAC>: le ultime 6 cifre, oppure
// tutte e 12 se /shelly riporta longid = 1. È anche il client id MQTT (shellies/<id>/...).
// Solo i modelli verificati su un dispositivo reale
export const SHELLY_GEN1_ID_PREFIXES: Record<string, string> = {
	"SHHT-1": "shellyht",
	"SHEM": "shellyem",
};

// Gen1 a batteria, che dormono: lo stato arriva solo dalla coda e online false non vuol dire irraggiungibile
export const SHELLY_GEN1_SLEEPING_MODELS: string[] = ["SHHT-1"];

// vero per uno Shelly di prima generazione che dorme (a batteria)
export const isSleepingShelly = (generation: number | null, model: string | null): boolean => (
	generation === 1 && SHELLY_GEN1_SLEEPING_MODELS.includes((''+ (model ?? '')).trim().toUpperCase())
);
