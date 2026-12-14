import {
	SHELLY_FULL_FEATURES,
	ShellyMqttConfigUpdate,
	ShellyMqttSetConfigResult
} from "./shelly.device.models";
import {isRecord, log, requireEnvironmentVariable} from "../../../utils/utils";
import {
	componentStatus,
	DeviceChannelStatusRead,
	DeviceStatusChannel,
	readPropertyPath
} from "../device.utils";
import {executePromiseSequence} from "../../../utils/promise-utils";

export const SHELLY_FEATURE: string[] = [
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
];

const SHELLY_SERVICE_FEATURES = new Set([
	'MQTT',
	'Shelly',
	'Sys',
	'Cloud',
	'WiFi',
	'BLE',
	'Matter'
]);

const SHELLY_RPC_TIMEOUT_MS = 3_000;

export type ShellyRpcErrorKind =
	| 'UNSUPPORTED_FEATURE'
	| 'TIMEOUT'
	| 'NETWORK'
	| 'HTTP'
	| 'RPC'
	| 'INVALID_RESPONSE';

export class ShellyRpcError extends Error {
	constructor(
		message: string,
		readonly kind: ShellyRpcErrorKind,
		readonly method: string,
		readonly ip: string,
		readonly httpStatus: number | null = null,
		readonly rpcCode: number | null = null
	) {
		super(message);
		this.name = 'ShellyRpcError';
	}
}

export const isShellyUnavailableError = (error: unknown): boolean => (
	error instanceof ShellyRpcError
	&& (error.kind === 'TIMEOUT' || error.kind === 'NETWORK')
);

// funzione che il modello non ha: nella lettura completa è un caso normale, non un errore.
// È l'unica eccezione alla regola del log in ogni catch, per non riempire il log a ogni rilettura
export const isShellyMissingFeatureError = (error: unknown): boolean => (
	error instanceof ShellyRpcError
	&& (
		error.kind === 'UNSUPPORTED_FEATURE'
		|| (error.kind === 'RPC' && error.rpcCode === -105)
		|| (error.kind === 'HTTP' && error.httpStatus === 404)
	)
);


/* Light ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Light


config ------------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "name": null,
  "initial_state": "restore_last",
  "auto_on": true,
  "auto_on_delay": 60,
  "auto_off": true,
  "auto_off_delay": 60,
  "transition_duration": 3,
  "min_brightness_on_toggle": 3,
  "button_presets": {
    "button_doublepush": {
      "brightness": 100
    }
  },
  "night_mode": {
    "enable": true,
    "brightness": 50,
    "active_between": [
      "21:45",
      "05:30"
    ]
  }
}

status -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "source": "timer",
  "tag": null,
  "output": false,
  "brightness": 50,
  "timer_started_at": 1626942399.36,
  "timer_duration": 60,
  "transition": {
    "target": {
      "output": true,
      "brightness": 100
    },
    "started_at": 1626942399.36,
    "duration": 20
  }
}

 */

// set
// /rpc/Light.Set?id=0&on=true&brightness=50&transition_duration=20
export const getShellyLightSet = (ip: string, isOn: boolean, brightness: number, transitionDuration: number) => {
	return (
		fetch(`http://${ ip }/rpc/Light.Set?id=0&on=${ !!isOn }&brightness=${ brightness }&transition_duration=${ transitionDuration }`)
			.then((r) => r.json())
			.catch((e: any) => {
				log('errore in getShellyLightSet');
				log(e);
				return Promise.reject(e);
			})
	)
};

// toggle
export const getShellyLightToggle = (ip: string) => { return fetch(`http://${ ip }/rpc/Light.Toggle?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyLightToggle');
	log(e);
	return Promise.reject(e);
}) };

// dimUp
export const getShellyDimUp = (ip: string, fadeRate: number) => {
	return (
		fetch(`http://${ ip }/rpc/Light.DimUp?id=0&fade_rate=${ fadeRate || 3 }`)
			.then((r) => r.json())
			.catch((e: any) => {
				log('errore in getShellyDimUp');
				log(e);
				return Promise.reject(e);
			})
	)
};

// dimDown
export const getShellyDimDown = (ip: string, fadeRate: number) => {
	return (
		fetch(`http://${ ip }/rpc/Light.DimDown?id=0&fade_rate=${ fadeRate || 3 }`)
			.then((r) => r.json())
			.catch((e: any) => {
				log('errore in getShellyDimDown');
				log(e);
				return Promise.reject(e);
			})
	)
};

// dimStop
export const getShellyDimStop = (ip: string) => { return fetch(`http://${ ip }/rpc/Light.DimStop?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyDimStop');
	log(e);
	return Promise.reject(e);
}) };

// setAll
/*
{
  "results": [
    {
      "code": -109,
      "message": "Precondition failed: Output not calibrated! Brightness and transition_duration are not allowed."
    },
    null
  ]
}
 */
export const getShellyLightAllSet = (ip: string, isOn: boolean, brightness: number, transitionDuration: number) => {
	return (
		fetch(`http://${ ip }/rpc/Light.SetAll?on=${ !!isOn }&brightness=${ brightness }&transition_duration=${ transitionDuration }`)
			.then((r) => r.json())
			.catch((e: any) => {
				log('errore in getShellyLightAllSet');
				log(e);
				return Promise.reject(e);
			})
	)
};

// setMany
/*
{
  "results": [
    null,
    null,
    {
      "code": -105,
      "message": "id 2 not found"
    }
  ]
}
 */
export const getShellyLightListSet = (ip: string, isOn: boolean, brightness: number, idList: number[] ,transitionDuration: number) => {
	return (
		fetch(`http://${ip}/rpc/Light.SetMany?ids=${ idList }&on=${ !!isOn }&brightness=${ brightness }&transition_duration=${transitionDuration}`)
			.then((r) => r.json())
			.catch((e: any) => {
				log('errore in getShellyLightListSet');
				log(e);
				return Promise.reject(e);
			})
	)
}

// calibrate
export const getShellyLightCalibrate = (ip: string) => { return fetch(`http://${ ip }/rpc/Light.Calibrate?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyLightCalibrate');
	log(e);
	return Promise.reject(e);
}) };

// on
/*
{
  "ison": true,
  "brightness": 100,
  "transition": 10,
  "has_timer": true,
  "timer_started_at": 258,
  "timer_duration": 10,
  "timer_remaining": 1.98,
  "source": "http"
}
 */
// /light/0?turn=on



/*
PM1 ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/PM1


config -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "name": "PM1device",
  "reverse": false,
  "alarms": {
    "voltage": [
      200,
      250
    ],
    "current": [
      0.2,
      12
    ],
    "power": [
      20,
      1200
    ]
  }
}

status -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "voltage": 225.9,
  "current": 0,
  "apower": 0,
  "freq": 50,
  "aenergy": {
    "total": 11.679,
    "by_minute": [
      0,
      0,
      0
    ],
    "minute_ts": 1654511972
  },
  "ret_aenergy": {
    "total": 4.126,
    "by_minute": [
      0,
      0,
      0
    ],
    "minute_ts": 1654511318
  },
  "errors": [
    "power_meter_failure",
    "out_of_range:voltage",
    "out_of_range:current",
    "out_of_range:apower",
    "out_of_range:aprtpower"
  ]
}
 */




/*
RGB ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/RGB


config -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "name": null,
  "in_mode": "dim",
  "initial_state": "restore_last",
  "auto_on": true,
  "auto_on_delay": 60,
  "auto_off": true,
  "auto_off_delay": 60,
  "transition_duration": 3,
  "min_brightness_on_toggle": 3,
  "button_presets": {
    "button_doublepush": {
      "brightness": 100,
      "rgb": [
        255,
        255,
        255
      ]
    }
  },
  "night_mode": {
    "enable": true,
    "brightness": 50,
    "rgb": [
      255,
      255,
      255
    ],
    "active_between": [
      "21:45",
      "05:30"
    ]
  },
  "button_fade_rate": 3
}

status -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "source": "timer",
  "tag": null,
  "output": true,
  "rgb": [
    0,
    0,
    127
  ],
  "brightness": 50,
  "timer_started_at": 1626942399.36,
  "timer_duration": 60,
  "transition": {
    "target": {
      "output": true,
      "brightness": 50,
      "rgb": [
        20,
        30,
        40
      ]
    },
    "started_at": 1626942399.36,
    "duration": 20
  },
  "temperature": {
    "tC": 53.1,
    "tF": 127.6
  },
  "aenergy": {
    "total": 0.55
  },
  "apower": 2,
  "current": 0.165,
  "voltage": 12.1
}
*/
// set
export const getShellyRGBSet = (ip: string, isOn: boolean, brightness: number, rgb: number[] ,transitionDuration: number) => {
	return (
		fetch(`http://${ ip }/rpc/RGB.Set?id=0&on=${ !!isOn }&brightness=${ brightness }&rgb=${ rgb }&transition_duration=${ transitionDuration }`)
			.then((r) => r.json())
			.catch((e: any) => {
				log('errore in getShellyRGBSet');
				log(e);
				return Promise.reject(e);
			})
	)
};

// toggle
export const getShellyRGBToggle = (ip: string) => { return fetch(`http://${ ip }/rpc/RGB.Toggle?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyRGBToggle');
	log(e);
	return Promise.reject(e);
}) };

// dimUp
export const getShellyRGBDimUp = (ip: string, fadeRate: number) => { return fetch(`http://${ ip }/rpc/RGB.DimUp?id=0&fade_rate=${ fadeRate }`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyRGBDimUp');
	log(e);
	return Promise.reject(e);
}) };

// dimDown
export const getShellyRGBDimDown = (ip: string, fadeRate: number) => { return fetch(`http://${ ip }/rpc/RGB.DimDown?id=0&fade_rate=${ fadeRate }`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyRGBDimDown');
	log(e);
	return Promise.reject(e);
}) };

// dimStop
export const getShellyRGBDimStop = (ip: string) => { return fetch(`http://${ ip }/rpc/RGB.DimStop?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyRGBDimStop');
	log(e);
	return Promise.reject(e);
}) };


/*
Shelly ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Shelly


config -----------------------------------------------------------------------------------------------------------------
{
  "ble": {
    "enable": true
  },
  "cloud": {
    "enable": false,
    "server": "iot.shelly.cloud:6012/jrpc"
  },
  "eth": {
    "enable": true,
    "ipv4mode": "dhcp",
    "ip": null,
    "netmask": null,
    "gw": null,
    "nameserver": null
  },
  "input:0": {
    "id": 0,
    "name": null,
    "type": "switch",
    "invert": false
  },
  "input:1": {
    "id": 1,
    "name": null,
    "type": "switch",
    "invert": false
  },
  "input:2": {
    "id": 2,
    "name": null,
    "type": "switch",
    "invert": false
  },
  "input:3": {
    "id": 3,
    "name": null,
    "type": "switch",
    "invert": false
  },
  "mqtt": {
    "enable": false,
    "server": null,
    "user": null,
    "pass": null
  },
  "switch:0": {
    "id": 0,
    "name": null,
    "in_mode": "follow",
    "initial_state": "match_input",
    "auto_on": true,
    "auto_on_delay": 60,
    "auto_off": true,
    "auto_off_delay": 60,
    "power_limit": 3500,
    "voltage_limit": 280,
    "current_limit": 16
  },
  "switch:1": {
    "id": 1,
    "name": null,
    "in_mode": "follow",
    "initial_state": "match_input",
    "auto_on": false,
    "auto_on_delay": 60,
    "auto_off": false,
    "auto_off_delay": 60,
    "power_limit": 3500,
    "voltage_limit": 280,
    "current_limit": 16
  },
  "switch:2": {
    "id": 2,
    "name": null,
    "in_mode": "follow",
    "initial_state": "match_input",
    "auto_on": true,
    "auto_on_delay": 345,
    "auto_off": true,
    "auto_off_delay": 2,
    "power_limit": 3500,
    "voltage_limit": 280,
    "current_limit": 16
  },
  "switch:3": {
    "id": 3,
    "name": null,
    "in_mode": "follow",
    "initial_state": "match_input",
    "auto_on": false,
    "auto_on_delay": 60,
    "auto_off": false,
    "auto_off_delay": 60,
    "power_limit": 3500,
    "voltage_limit": 280,
    "current_limit": 16
  },
  "sys": {
    "device": {
      "name": null,
      "mac": "F008D1D8B8B8",
      "fw_id": "20210720-153353/0.6.7-gc36674b"
    },
    "location": {
      "tz": "Europe/Sofia",
      "lat": 42.67236,
      "lon": 23.38738
    },
    "ui_data": {},
    "sntp": {
      "server": "time.google.com"
    }
  },
  "wifi": {
    "ap": {
      "ssid": "ShellyPro4PM-F008D1D8B8B8",
      "is_open": true,
      "enable": true
    },
    "sta": {
      "ssid": null,
      "is_open": true,
      "enable": false,
      "ipv4mode": "dhcp",
      "ip": null,
      "netmask": null,
      "gw": null,
      "nameserver": null
    },
    "sta1": {
      "ssid": null,
      "is_open": true,
      "enable": false,
      "ipv4mode": "dhcp",
      "ip": null,
      "netmask": null,
      "gw": null,
      "nameserver": null
    },
    "ws": {
      "enable": false,
      "server": null,
      "ssl_ca": "ca.pem"
    },
    "roam": {
      "rssi_thr": -80,
      "interval": 60
    }
  }
}

status -----------------------------------------------------------------------------------------------------------------
{
  "ble": {},
  "cloud": {
    "connected": false
  },
  "eth": {
    "ip": "10.33.55.170"
  },
  "input:0": {
    "id": 0,
    "state": false
  },
  "input:1": {
    "id": 1,
    "state": false
  },
  "input:2": {
    "id": 2,
    "state": false
  },
  "input:3": {
    "id": 3,
    "state": false
  },
  "mqtt": {
    "connected": false
  },
  "switch:0": {
    "id": 0,
    "source": "timer",
    "output": true,
    "timer_started_at": 1626935739.79,
    "timer_duration": 60,
    "apower": 8.9,
    "voltage": 237.5,
    "aenergy": {
      "total": 6.532,
      "by_minute": [
        45.199,
        47.141,
        88.397
      ],
      "minute_ts": 1626935779
    },
    "temperature": {
      "tC": 23.5,
      "tF": 74.4
    }
  },
  "switch:1": {
    "id": 1,
    "source": "init",
    "output": false,
    "apower": 0,
    "voltage": 237.5,
    "aenergy": {
      "total": 0,
      "by_minute": [
        0,
        0,
        0
      ],
      "minute_ts": 1626935779
    },
    "temperature": {
      "tC": 23.5,
      "tF": 74.4
    }
  },
  "switch:2": {
    "id": 2,
    "source": "timer",
    "output": false,
    "timer_started_at": 1626935591.8,
    "timer_duration": 345,
    "apower": 0,
    "voltage": 237.5,
    "aenergy": {
      "total": 0.068,
      "by_minute": [
        0,
        0,
        0
      ],
      "minute_ts": 1626935779
    },
    "temperature": {
      "tC": 23.5,
      "tF": 74.4
    }
  },
  "switch:3": {
    "id": 3,
    "source": "init",
    "output": false,
    "apower": 0,
    "voltage": 237.5,
    "aenergy": {
      "total": 0,
      "by_minute": [
        0,
        0,
        0
      ],
      "minute_ts": 1626935779
    },
    "temperature": {
      "tC": 23.5,
      "tF": 74.4
    }
  },
  "sys": {
    "mac": "A8032ABE54DC",
    "restart_required": false,
    "time": "16:06",
    "unixtime": 1650035219,
    "last_sync_ts": 1650035219,
    "uptime": 11081,
    "ram_size": 254744,
    "ram_free": 151560,
    "fs_size": 458752,
    "fs_free": 180224,
    "cfg_rev": 26,
    "kvs_rev": 2725,
    "schedule_rev": 0,
    "webhook_rev": 0,
    "available_updates": {
      "stable": {
        "version": "0.10.1"
      }
    }
  },
  "wifi": {
    "sta_ip": null,
    "status": "disconnected",
    "ssid": null,
    "rssi": 0
  },
  "ws": {
    "connected": true
  }
}
*/
// device info
/*
{
  "id": "shellypro4pm-f008d1d8b8b8",
  "mac": "F008D1D8B8B8",
  "model": "SPSW-004PE16EU",
  "gen": 2,
  "fw_id": "20210720-153353/0.6.7-gc36674b",
  "ver": "0.6.7",
  "app": "FourPro",
  "auth_en": true,
  "auth_domain": "shellypro4pm-f008d1d8b8b8"
}
 */
// /shelly

// list methods
export const getShellyListMethods = (ip: string) => { return fetch(`http://${ ip }/rpc/Shelly.ListMethods`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyListMethods');
	log(e);
	return Promise.reject(e);
}) };



/*
Smoke ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Smoke/


config -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "name": null
}
status -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "alarm": true,
  "mute": false
}
*/
// mute
export const getShellySmokeMute = (ip: string) => { return fetch(`http://${ ip }/rpc/Smoke.Mute?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellySmokeMute');
	log(e);
	return Promise.reject(e);
}) };



/*
Switch ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Switch/


config -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "name": "Switchdsds",
  "in_mode": "follow",
  "in_locked": false,
  "initial_state": "match_input",
  "auto_on": false,
  "auto_on_delay": 60,
  "auto_off": false,
  "auto_off_delay": 60,
  "autorecover_voltage_errors": false,
  "power_limit": 4480,
  "voltage_limit": 280,
  "undervoltage_limit": 0,
  "current_limit": 16,
  "counts": {
    "enable": true,
    "power_thr": 100
  }
}
status -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "source": "WS_in",
  "tag": null,
  "output": false,
  "apower": 0,
  "voltage": 225.9,
  "current": 0,
  "freq": 50,
  "aenergy": {
    "total": 11.679,
    "by_minute": [
      0,
      0,
      0
    ],
    "minute_ts": 1654511972
  },
  "ret_aenergy": {
    "total": 5.817,
    "by_minute": [
      0,
      0,
      0
    ],
    "minute_ts": 1654511615
  },
  "counts": {
    "on_time": 2100,
    "on_time_rst_ts": 1654512115,
    "switch_on": 10,
    "switch_on_rst_ts": 1654513510,
    "on_above_thr": 1500,
    "on_above_thr_rst_ts": 1654514611
  },
  "temperature": {
    "tC": 53.3,
    "tF": 127.9
  }
}
*/

// toggle
export const getShellySwitchToggle = (ip: string) => { return fetch(`http://${ ip }/rpc/Switch.Toggle?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellySwitchToggle');
	log(e);
	return Promise.reject(e);
}) };

//on
// /relay/0?turn=on


export const onShellySwitch = (ip: string) => {
	return fetch(`http://${ ip }/rpc/Switch.Set?id=0&on=true`)
		.then((r) => r.json())
		.catch((e: any) => {
			log('errore in onShellySwitch');
			log(e);
			return Promise.reject(e);
		})
}

export const offShellySwitch = (ip: string) => { return fetch(`http://${ ip }/rpc/Switch.Set?id=0&on=false`).then((r) => r.json()).catch((e: any) => {
	log('errore in offShellySwitch');
	log(e);
	return Promise.reject(e);
}) };


// accende o spegne l'uscita switch:<id> (Switch.Set); usata dalle azioni dei timer.
// Passa da requestShellyRpc per il timeout: uno Shelly che ha cambiato indirizzo dà un errore riconoscibile
// (isShellyUnavailableError) dopo pochi secondi, invece di tenere ferma la richiesta
export const setShellySwitch = (ip: string, id: number, on: boolean) => (
	requestShellyRpc<unknown>(ip, `Switch.Set?id=${ id }&on=${ on }`)
		.then((result: unknown) => result)
		.catch((e: any) => {
			log(`errore in setShellySwitch: switch:${ id } on=${ on } su ${ ip }`);
			log(e);
			return Promise.reject(e);
		})
);


export const invertShellySwitch = (ip: string) => (
	getShellyFeatureConfig('Switch', ip)
		.then((inputConfigData: any) => {
			let inversion: boolean = !inputConfigData.invert;
			return setInvertShellySwitch(ip, inversion);
			// return (
			// 	fetch(`http://${ip}/rpc/Input.SetConfig?id=0&config={"invert":${ inversion }`)
			// 		.then((r) => r.json())
			// 		.catch((e: any) => {
			// 			log('errore in invertShellySwitch');
			// 			log(e);
			// 			return Promise.reject(e);
			// 		})
			// )
		})
)

export const setInvertShellySwitch = (ip: string, inversion: boolean) => {
	return fetch(`http://${ip}/rpc/Input.SetConfig?id=0&config={"invert":${ inversion }`)
		.then((r) => r.json())
		.catch((e: any) => {
			log('errore in setInvertShellySwitch');
			log(e);
			return Promise.reject(e);
		})
}


/*
Temperature ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Temperature


config -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "name": null,
  "report_thr_C": 0.5,
  "offset_C": 0
}
status -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "tC": 24.4,
  "tF": 75.9
}
*/



/*
WiFi ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/PM1


config -----------------------------------------------------------------------------------------------------------------
{
  "ap": {
    "ssid": "ShellyPlus2PM-A8032AB636EC",
    "is_open": true,
    "enable": true,
    "range_extender": {
      "enable": false
    }
  },
  "sta": {
    "ssid": "Allterco WiFi",
    "is_open": false,
    "enable": true,
    "ipv4mode": "dhcp",
    "ip": null,
    "netmask": null,
    "gw": null,
    "nameserver": null
  },
  "sta1": {
    "ssid": null,
    "is_open": true,
    "enable": false,
    "ipv4mode": "dhcp",
    "ip": null,
    "netmask": null,
    "gw": null,
    "nameserver": null
  },
  "roam": {
    "rssi_thr": -80,
    "interval": 60
  }
}
status -----------------------------------------------------------------------------------------------------------------
{
  "sta_ip": "192.168.206.97",
  "status": "got ip",
  "ssid": "Allterco WiFi",
  "channel": 11,
  "rssi": -56,
  "ap_client_count": 0
}
*/

// scan
/*
{
  "results": [
    {
      "ssid": "ShellyPro4PM-F008D1D89064",
      "bssid": "f0:08:d1:d8:90:65",
      "auth": 0,
      "channel": 11,
      "rssi": -70
    },
    {
      "ssid": "Shelly",
      "bssid": "26:18:d6:82:2b:80",
      "auth": 3,
      "channel": 11,
      "rssi": -87
    },
    {
      "ssid": "Allterco Guests",
      "bssid": "ba:fb:e4:f7:0f:7f",
      "auth": 0,
      "channel": 6,
      "rssi": -59
    }
  ]
}
 */
export const getShellyWiFiScan = (ip: string) => { return fetch(`http://${ ip }/rpc/WiFi.Scan`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyWiFiScan');
	log(e);
	return Promise.reject(e);
}) };


// list AP
/*
{
  "ts": 1655723139,
  "ap_clients": [
    {
      "mac": "a4:97:b1:d0:59:65",
      "ip": "192.168.33.64",
      "ip_static": false,
      "mport": 0,
      "since": 1655723070
    }
  ]
}
 */
export const getShellyWiFiAllAP = (ip: string) => { return fetch(`http://${ ip }/rpc/WiFi.ListAPClients`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyWiFiAllAP');
	log(e);
	return Promise.reject(e);
}) };



/*
Sys ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Sys


config -----------------------------------------------------------------------------------------------------------------
{
  "device": {
    "name": null,
    "mac": "A8032AB636EC",
    "fw_id": "20220527-091739/0.10.2-beta4-gecc3a61",
    "eco_mode": false,
    "profile": "cover",
    "discoverable": false,
    "tls_check_cert_validity_time": true,
    "enhanced_security": false
  },
  "location": {
    "tz": "Europe/Sofia",
    "lat": 42.6534,
    "lon": 23.31119
  },
  "debug": {
    "mqtt": {
      "enable": false
    },
    "websocket": {
      "enable": false
    },
    "udp": {
      "addr": null
    }
  },
  "ui_data": {},
  "rpc_udp": {
    "dst_addr": null,
    "listen_port": null
  },
  "sntp": {
    "server": "time.google.com"
  },
  "cfg_rev": 10
}
status -----------------------------------------------------------------------------------------------------------------
{
  "mac": "A8032AB636EC",
  "restart_required": false,
  "time": "16:20",
  "unixtime": 1654694407,
  "last_sync_ts": 1654694307,
  "uptime": 120,
  "ram_size": 253464,
  "ram_free": 146012,
  "fs_size": 458752,
  "fs_free": 212992,
  "cfg_rev": 10,
  "kvs_rev": 277,
  "schedule_rev": 0,
  "webhook_rev": 0,
  "btrelay_rev": 0,
  "available_updates": {
    "stable": {
      "version": "0.10.2"
    }
  },
  "provisioning": {
    "stage": "pending",
    "started_at": 1654694292,
    "started_ut": 5,
    "duration": 900
  }
}
*/

// set time
export const getShellySystemSetTime = (ip: string, unixTime: number | string) => { return fetch(`http://${ ip }/rpc/Sys.SetTime?unixtime=${ unixTime }`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellySystemSetTime');
	log(e);
	return Promise.reject(e);
}) };



/*
Matter ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Matter


config -----------------------------------------------------------------------------------------------------------------
{
  "enable": true
}
status -----------------------------------------------------------------------------------------------------------------
{
  "num_fabrics": 0,
  "commissionable": true
}
*/

// setup code
/*
{
  "qr_code": "MT:00000O-O03.3QG5.000",
  "manual_code": "00576700759"
}
 */
export const getShellyMatterSetupCodeData = (ip: string) => { return fetch(`http://${ip}/rpc/Matter.GetSetupCode?`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyMatterSetupCodeData');
	log(e);
	return Promise.reject(e);
}) };



/*
MQTT ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Mqtt


config -----------------------------------------------------------------------------------------------------------------
{
  "enable": false,
  "server": null,
  "user": null,
  "ssl_ca": null,
  "topic_prefix": "shellypro1-84cca87c1f90",
  "rpc_ntf": true,
  "status_ntf": false,
  "use_client_cert": false,
  "enable_rpc": true,
  "enable_control": true
}
status -----------------------------------------------------------------------------------------------------------------
{
  "connected": false
}
*/




/*
EMData ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/EMData


config -----------------------------------------------------------------------------------------------------------------
{}
status -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "a_total_act_energy": 0,
  "a_total_act_ret_energy": 0,
  "b_total_act_energy": 0,
  "b_total_act_ret_energy": 0,
  "c_total_act_energy": 0,
  "c_total_act_ret_energy": 0,
  "total_act": 0,
  "total_act_ret": 0
}
*/

// get records
/*
{
  "data_blocks": [
    {
      "ts": 1657739460,
      "period": 60,
      "records": 1
    },
    {
      "ts": 180,
      "period": 60,
      "records": 1
    },
    {
      "ts": 1657739580,
      "period": 60,
      "records": 2
    }
  ]
}
 */
export const getShellyEMRecords = (ip: string) => { return fetch(`http://${ ip }/rpc/EMData.GetRecords?id=0&ts=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyEMRecords');
	log(e);
	return Promise.reject(e);
}) };


// getData
/*
{
  "keys": [
    "a_total_act_energy",
    "a_fund_act_energy",
    "a_total_act_ret_energy",
    "a_fund_act_ret_energy",
    "a_lag_react_energy",
    "a_lead_react_energy",
    "a_max_act_power",
    "a_min_act_power",
    "a_max_aprt_power",
    "a_min_aprt_power",
    "a_max_voltage",
    "a_min_voltage",
    "a_avg_voltage",
    "a_max_current",
    "a_min_current",
    "a_avg_current",
    "b_total_act_energy",
    "b_fund_act_energy",
    "b_total_act_ret_energy",
    "b_fund_act_ret_energy",
    "b_lag_react_energy",
    "b_lead_react_energy",
    "b_max_act_power",
    "b_min_act_power",
    "b_max_aprt_power",
    "b_min_aprt_power",
    "b_max_voltage",
    "b_min_voltage",
    "b_avg_voltage",
    "b_max_current",
    "b_min_current",
    "b_avg_current",
    "c_total_act_energy",
    "c_fund_act_energy",
    "c_total_act_ret_energy",
    "c_fund_act_ret_energy",
    "c_lag_react_energy",
    "c_lead_react_energy",
    "c_max_act_power",
    "c_min_act_power",
    "c_max_aprt_power",
    "c_min_aprt_power",
    "c_max_voltage",
    "c_min_voltage",
    "c_avg_voltage",
    "c_max_current",
    "c_min_current",
    "c_avg_current",
    "n_max_current",
    "n_min_current",
    "n_avg_current"
  ],
  "data": [
    {
      "ts": 0,
      "period": 60,
      "values": [
        [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
      ]
    }
  ],
  "next_record_ts": 1656357000
}
 */
export const getShellyEMData = (ip: string, from: number, to: number) => { return fetch(`http://${ ip }/rpc/EMData.GetData?id=0&ts=${ from }&end_ts=${ to }`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyEMData');
	log(e);
	return Promise.reject(e);
}) };


// delete all data
export const getShellyEMDeleteAllData = (ip: string) => { return fetch(`http://${ ip }/rpc/EMData.DeleteAllData?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyEMDeleteAllData');
	log(e);
	return Promise.reject(e);
}) };

// get net energy
/*
{
  "keys": [
    "a_net_act_energy",
    "b_net_act_energy",
    "c_net_act_energy"
  ],
  "data": [
    {
      "ts": 1720256400,
      "period": 300,
      "values": [
        [
          -150.5384,
          -150.5615,
          -239.8302
        ],
        [
          -150.5172,
          -151.1119,
          -238.9687
        ]
      ]
    }
  ],
  "next_record_ts": 1725276720
}
 */
export const getShellyEMGetEnergy = (ip: string, from: number, period: number) => { return fetch(`http://${ ip }/rpc/EMData.GetNetEnergies?id=0&ts=${ from }&period=${ period || 300 }`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyEMGetEnergy');
	log(e);
	return Promise.reject(e);
}) };



/*
Cover ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Cover


config -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "name": "myCover",
  "motor": {
    "idle_power_thr": 2,
    "idle_confirm_period": 0.25
  },
  "maxtime_open": 60,
  "maxtime_close": 60,
  "initial_state": "stopped",
  "invert_directions": false,
  "maintenance_mode": false,
  "in_mode": "dual",
  "in_locked": false,
  "swap_inputs": false,
  "safety_switch": {
    "enable": false,
    "direction": "both",
    "action": "stop",
    "allowed_move": null
  },
  "power_limit": 2800,
  "voltage_limit": 280,
  "undervoltage_limit": 0,
  "current_limit": 10,
  "obstruction_detection": {
    "enable": false,
    "direction": "open",
    "action": "stop",
    "power_thr": 120,
    "holdoff": 1
  }
}
status -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "source": "limit_switch",
  "tag": null,
  "state": "open",
  "apower": 0,
  "voltage": 233,
  "current": 0,
  "pf": 0,
  "freq": 50,
  "aenergy": {
    "total": 48.996,
    "by_minute": [
      0,
      0,
      0
    ],
    "minute_ts": 1654604045
  },
  "temperature": {
    "tC": 55.4,
    "tF": 131.7
  },
  "pos_control": true,
  "last_direction": "open",
  "current_pos": 100
}
*/


// calibrate
export const getShellyCoverCalibrate = (ip: string) => { return fetch(`http://${ ip }/rpc/Cover.Calibrate?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyCoverCalibrate');
	log(e);
	return Promise.reject(e);
}) };


// open
export const getShellyCoverOpen = (ip: string) => { return fetch(`http://${ ip }/rpc/Cover.Open?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyCoverOpen');
	log(e);
	return Promise.reject(e);
}) };

// close
export const getShellyCoverClose = (ip: string) => { return fetch(`http://${ ip }/rpc/Cover.Close?id=0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyCoverClose');
	log(e);
	return Promise.reject(e);
}) };

// go to position
export const getShellyCoverToPosition = (ip: string, position: number) => { return fetch(`http://${ ip }/rpc/Cover.GoToPosition?id=0&pos=${ position }`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyCoverToPosition');
	log(e);
	return Promise.reject(e);
}) };

// roller
/*
{
   "state":"stop",
   "source":"init",
   "power":0.0,
   "is_valid":true,
   "safety_switch":false,
   "overtemperature":false,
   "stop_reason":"normal",
   "last_direction":"close",
   "calibrating":false,
   "positioning":false
}
 */
export const getShellyCoverRoller = (ip: string) => { return fetch(`http://${ ip }/roller/0`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyCoverRoller');
	log(e);
	return Promise.reject(e);
}) };


/*
Illuminance ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Illuminance


config -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "name": null,
  "dark_thr": 200,
  "bright_thr": 300
}
status -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "lux": 350,
  "illumination": "bright",
  "errors": [
    "out_of_range"
  ]
}
*/




/*
Presence ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Presence


config -----------------------------------------------------------------------------------------------------------------
{
  "enable": true,
  "num_tracks": 6,
  "zmin": 0,
  "zmax": 3,
  "sensor": {
    "flipped": false,
    "height": 2,
    "tilt": 15,
    "points": 40,
    "velocity": 0.1,
    "snr": 40,
    "max_velocity": 20,
    "position": "center",
    "power": "high",
    "sensitivity": "high",
    "state": {
      "det_act_thr": 3,
      "det_free_thr": 3,
      "act_free_thr": 12,
      "stat_free_thr": 500,
      "sleep_free_thr": 6000
    }
  },
  "ui": {
    "imperial": false
  },
  "blind": [
    [
      -1,
      0,
      1,
      1
    ]
  ],
  "leds": {
    "brightness": 20,
    "night_mode": {
      "enable": false,
      "brightness": 20,
      "active_between": []
    }
  },
  "main_zone": "presencezone:200"
}
status -----------------------------------------------------------------------------------------------------------------
{
  "live_track": {
    "timer_started_at": 1756124368.33,
    "timer_duration": 60,
    "interval": 1
  }
}
*/

// delete zone
export const getShellyPresenceDeleteZone = (ip: string, id: number) => { return fetch(`http://${ ip }/rpc/Presence.DeleteZone?id=${ id }`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyPresenceDeleteZone');
	log(e);
	return Promise.reject(e);
}) };

// calibrate
export const getShellyPresenceCalibrate = (ip: string) => { return fetch(`http://${ ip }/rpc/Presence.TiltCalibrate`).then((r) => r.json()).catch((e: any) => {
	log('errore in getShellyPresenceCalibrate');
	log(e);
	return Promise.reject(e);
}) };




/*
Humidity ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Humidity


config -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "name": null,
  "report_thr": 5,
  "offset": 0
}
status -----------------------------------------------------------------------------------------------------------------
{
  "id": 0,
  "rh": 73.7
}
*/


/*
Cloud ===============================================================================================================
https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Cloud


config -----------------------------------------------------------------------------------------------------------------
{
  "enable": false,
  "server": "iot.shelly.cloud:6012/jrpc"
}
status -----------------------------------------------------------------------------------------------------------------
{
  "connected": true
}
*/





// ##############################################################################################################################

type ShellyRpcErrorPayload = {
	error?: {
		code?: unknown;
		message?: unknown;
	};
};

const shellyRpcError = (
	payload: unknown
): {code: number | null; message: string} | null => {
	if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
		return null;
	}

	const error = (payload as ShellyRpcErrorPayload).error;
	if (!error || typeof error !== 'object') return null;

	return {
		code: typeof error.code === 'number' ? error.code : null,
		message: typeof error.message === 'string'
			? error.message
			: 'errore RPC non specificato'
	};
};

const requestShellyRpc = <T>(
	ip: string,
	method: string,
	options: RequestInit = {}
): Promise<T> => (
	fetch(`http://${ip}/rpc/${method}`, {
		...options,
		signal: AbortSignal.timeout(SHELLY_RPC_TIMEOUT_MS)
	})
		.then(response => {
			if (!response.ok) {
				return Promise.reject(
					new ShellyRpcError(
						`RPC Shelly ${method} fallita: HTTP ${response.status}`,
						'HTTP',
						method,
						ip,
						response.status
					)
				);
			}

			return response.json()
				.catch((e: any) => {
					// log('errore in requestShellyRpc');
					// log(e);
					return Promise.reject(
						new ShellyRpcError(
							`Risposta JSON non valida da RPC Shelly ${method}`,
							'INVALID_RESPONSE',
							method,
							ip,
							response.status
						)
					);
				});
		})
		.then((payload: unknown) => {
			const rpcError = shellyRpcError(payload);
			if (rpcError) {
				return Promise.reject(
					new ShellyRpcError(
						`RPC Shelly ${method} fallita: ${rpcError.message}`,
						'RPC',
						method,
						ip,
						null,
						rpcError.code
					)
				);
			}

			return payload as T;
		})
		.catch((error: unknown) => {
			if (isShellyMissingFeatureError(error)) {
				return Promise.reject(error);
			}

			// log('errore in requestShellyRpc');
			// log(error);
			if (error instanceof ShellyRpcError) {
				return Promise.reject(error);
			}

			if (
				error instanceof Error
				&& (error.name === 'TimeoutError' || error.name === 'AbortError')
			) {
				return Promise.reject(
					new ShellyRpcError(
						`Timeout RPC Shelly ${method} verso ${ip}`,
						'TIMEOUT',
						method,
						ip
					)
				);
			}

			return Promise.reject(
				new ShellyRpcError(
					`Dispositivo Shelly ${ip} non raggiungibile durante ${method}`,
					'NETWORK',
					method,
					ip
				)
			);
		})
);

const getShellyFeature = <T>(
	feature: string,
	ip: string,
	operation: 'GetConfig' | 'GetStatus'
): Promise<T> => {
	const method = `${feature}.${operation}`;

	if (!SHELLY_FEATURE.includes(feature)) {
		return Promise.reject(
			new ShellyRpcError(
				`Feature Shelly ${feature} non supportata per ${ip}`,
				'UNSUPPORTED_FEATURE',
				method,
				ip
			)
		);
	}

	const query = SHELLY_SERVICE_FEATURES.has(feature) ? '' : '?id=0';
	return requestShellyRpc<T>(ip, `${method}${query}`);
};

export const getShellyFeatureConfig = <T = unknown>(
	feature: string,
	ip: string
): Promise<T> => getShellyFeature<T>(feature, ip, 'GetConfig');

export const getShellyFeatureStatus = <T = unknown>(
	feature: string,
	ip: string
): Promise<T> => getShellyFeature<T>(feature, ip, 'GetStatus');

// componente con indice maggiore di 0 (es. `input:2` dello Shelly i4): la lettura completa chiede ogni funzione
// con id=0, quindi il suo stato non sta sotto la chiave della funzione (`Input`) ma sotto la propria
export const shellyIndexedComponentKey = (vendorComponent: string): string | null => {

	let parts: string[] = vendorComponent.trim().toLowerCase().split(':');
	if( parts.length !== 2 ) {
		return null;
	}

	let index: number = parseInt(''+ parts[1]);
	if( isNaN(index) || index === 0 ) {
		return null;
	}

	return parts[0] +':'+ index;
};

// stato del componente indicizzato: prima la sua chiave (messaggio `status/input:2`), poi Shelly.GetStatus della
// lettura completa, che riporta tutti i componenti con la chiave `input:2`
const shellyIndexedComponentStatus = (
	statusSnapshot: Record<string, unknown>,
	indexedKey: string
): unknown => {

	let ownKey: string | undefined = Object.keys(statusSnapshot)
		.find((key: string) => key.toLowerCase() === indexedKey)
	;
	if( ownKey !== undefined ) {
		return statusSnapshot[ownKey];
	}

	let shellyStatus: unknown = componentStatus(statusSnapshot, 'Shelly');
	if( !isRecord(shellyStatus) ) {
		return undefined;
	}

	return shellyStatus[indexedKey];
};

export const readShellyChannelStatus = (
	channel: DeviceStatusChannel,
	statusSnapshot: unknown
): DeviceChannelStatusRead => {
	if (
		!channel.vendorComponent
		|| !channel.vendorProperty
		|| !isRecord(statusSnapshot)
	) {
		return {found: false};
	}

	let indexedKey: string | null = shellyIndexedComponentKey(channel.vendorComponent);
	if( indexedKey ) {
		return readPropertyPath(
			shellyIndexedComponentStatus(statusSnapshot, indexedKey),
			channel.vendorProperty
		);
	}

	return readPropertyPath(
		componentStatus(statusSnapshot, channel.vendorComponent),
		channel.vendorProperty
	);
};

/**
 * Valore usato quando l'RSSI Wi-Fi non è disponibile.
 *
 * L'RSSI reale è espresso in dBm ed è sempre negativo, quindi `0` non è una
 * misura ottenibile e resta riservato a «non letto». È anche il valore
 * iniziale assegnato dal mapper della persistenza e dai DTO della PWA, così
 * l'assenza di lettura ha una sola rappresentazione in tutto il sistema.
 * La PWA lo riconosce come falsy e rende il dispositivo con opacità 0.
 */
export const SHELLY_SIGNAL_UNKNOWN: number = 0;

/**
 * Estrae l'RSSI dallo status Shelly appena letto. La conoscenza del componente
 * `WiFi` appartiene all'integrazione: il mapper comune non deve contenere
 * assunzioni sul payload vendor.
 */
export const readShellySignalStatus = (
	statusSnapshot: unknown
): number => {
	if (!isRecord(statusSnapshot)) {
		return SHELLY_SIGNAL_UNKNOWN;
	}

	const wifiStatus = componentStatus(statusSnapshot, 'WiFi');

	if (!isRecord(wifiStatus)) {
		return SHELLY_SIGNAL_UNKNOWN;
	}

	const rssi = wifiStatus.rssi;

	return typeof rssi === 'number' && Number.isFinite(rssi)
		? rssi
		: SHELLY_SIGNAL_UNKNOWN;
};

const isMissingFeature = (result: PromiseSettledResult<unknown>): boolean => (
	result.status === 'rejected'
	&& isShellyMissingFeatureError(result.reason)
);

const settledFeatureValues = (
	results: PromiseSettledResult<unknown>[]
): Record<string, unknown> => {
	const hasSuccessfulFeature = results.some(result => result.status === 'fulfilled');
	const fatalResult = results.find(result => (
		result.status === 'rejected' && !isMissingFeature(result)
	));

	if (!hasSuccessfulFeature && fatalResult?.status === 'rejected') {
		throw fatalResult.reason;
	}

	return Object.fromEntries(
		SHELLY_FULL_FEATURES.map((feature, index) => {
			const result = results[index];
			return [
				feature,
				result.status === 'fulfilled' ? result.value : {}
			];
		})
	);
};


export const getShellyFullConfig = (
	ip: string
): Promise<Record<string, unknown>> => (
	// settledInSequence(
	// 	SHELLY_FULL_FEATURES.map(
	// 		feature => () => getShellyFeatureConfig(feature, ip)
	// 	)
	// )
	executePromiseSequence(
		SHELLY_FULL_FEATURES.map(
				feature => () => getShellyFeatureConfig(feature, ip)
			)
	)
		.then(settledFeatureValues)
);

export const getShellyFullStatus = (
	ip: string
): Promise<Record<string, unknown>> => (
	// settledInSequence(
	executePromiseSequence(
		SHELLY_FULL_FEATURES.map(
			feature => () => getShellyFeatureStatus(feature, ip)
		)
	)
		.then(settledFeatureValues)
);

// Le due letture full sono concatenate e non più in `Promise.all`: altrimenti
// il dispositivo vedrebbe comunque due richieste contemporanee.
export const getShellyFullConfigAndStatus = (ip: string) => (
	getShellyFullConfig(ip)
		.then(config => (
			getShellyFullStatus(ip)
				.then(status => ({
					config,
					status,
					lastReadAt: Date.now()
				}))
		))
);

const postShellyRpc = <T>(
	ip: string,
	method: string,
	params: Record<string, unknown>
): Promise<T> => (
	requestShellyRpc<T>(ip, method, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json'
		},
		body: JSON.stringify(params)
	})
);

export const setShellyMqttConfig = (
	ip: string,
	config: ShellyMqttConfigUpdate
): Promise<ShellyMqttSetConfigResult> => (
	postShellyRpc<ShellyMqttSetConfigResult>(
		ip,
		'MQTT.SetConfig',
		{config}
	)
);

// imposta l'ingresso dello switch:<id> in modalità flip: ogni scatto dell'interruttore a muro
// commuta l'uscita, così i comandi dall'app non lo disallineano.
// All'accensione l'uscita torna com'era: lo Shelly rifiuta flip con match_input, che vale solo con follow
export const setShellySwitchFlipMode = (
	ip: string,
	id: number
): Promise<unknown> => (
	postShellyRpc<unknown>(
		ip,
		'Switch.SetConfig',
		{id, config: {in_mode: 'flip', initial_state: 'restore_last'}}
	)
);

// informazioni del dispositivo; `profile` c'è solo sui dispositivi con più profili (2PM: switch o cover)
export const getShellyDeviceInfo = (ip: string): Promise<Record<string, unknown>> => (
	postShellyRpc<Record<string, unknown>>(
		ip,
		'Shelly.GetDeviceInfo',
		{}
	)
);

// cambia il profilo del dispositivo: se è diverso da quello attivo lo Shelly si riavvia da solo
// e cancella webhook e schedulazioni
export const setShellyProfile = (ip: string, name: string): Promise<unknown> => (
	postShellyRpc<unknown>(
		ip,
		'Shelly.SetProfile',
		{name}
	)
);

// uscita switch:<id> a impulso: dopo ogni accensione lo Shelly la spegne da solo dopo delaySeconds,
// come la pressione di un pulsante
export const setShellySwitchPulseMode = (
	ip: string,
	id: number,
	delaySeconds: number
): Promise<unknown> => (
	postShellyRpc<unknown>(
		ip,
		'Switch.SetConfig',
		{id, config: {auto_off: true, auto_off_delay: delaySeconds}}
	)
);

// accende o spegne il dimmer light:<id> lasciando la luminosità com'è
export const setShellyLight = (
	ip: string,
	id: number,
	on: boolean
): Promise<unknown> => (
	postShellyRpc<unknown>(
		ip,
		'Light.Set',
		{id, on}
	)
);

// luminosità 1-100 del dimmer light:<id>, che si accende; 0 lo spegne senza toccare la luminosità salvata
export const setShellyLightBrightness = (
	ip: string,
	id: number,
	brightness: number
): Promise<unknown> => (
	postShellyRpc<unknown>(
		ip,
		'Light.Set',
		brightness > 0
			? {id, on: true, brightness}
			: {id, on: false}
	)
);

// Gen1: /status tradotto nello snapshot per componente, con gli stessi nomi delle rotte MQTT shellies/<id>/...:
// sensor (H&T: temperature, humidity, battery), relay<n> (output), emeter<n> (power, voltage, total in Wh),
// wifi (rssi, letto da readShellySignalStatus come per i Gen2).
// I componenti non hanno ':' perché lo snapshot Shelly si indicizza per nome senza indice.
// Un Gen1 che dorme non risponde: il risultato è null e chi chiama prosegue
export const getShellyGen1Status = (
	ip: string
): Promise<Record<string, unknown> | null> => (
	fetch(`http://${ ip }/status`, {signal: AbortSignal.timeout(3000)})
		.then((response: Response) => response.json())
		.then((status: any) => {
			
			let snapshot: Record<string, unknown> = {
				wifi: {rssi: status?.wifi_sta?.rssi ?? null}
			};
			
			if( !!status?.tmp || !!status?.hum || !!status?.bat ) {
				snapshot.sensor = {
					temperature: status?.tmp?.tC ?? null,
					humidity: status?.hum?.value ?? null,
					battery: status?.bat?.value ?? null
				};
			}
			
			(Array.isArray(status?.relays) ? status.relays : [])
				.forEach((relay: any, index: number) => {
					snapshot['relay'+ index] = {output: relay?.ison ?? null};
				})
			;
			
			(Array.isArray(status?.emeters) ? status.emeters : [])
				.forEach((emeter: any, index: number) => {
					snapshot['emeter'+ index] = {
						power: emeter?.power ?? null,
						voltage: emeter?.voltage ?? null,
						total: emeter?.total ?? null
					};
				})
			;
			
			return snapshot;
		})
		.catch((e: any) => {
			log(`errore in getShellyGen1Status: ${ ip } non risponde`);
			log(e);
			return null;
		})
);

// Gen1: id del dispositivo (device.hostname di /settings), che è anche il client id e l'id dei topic MQTT
export const getShellyGen1Id = (
	ip: string
): Promise<string | null> => (
	fetch(`http://${ ip }/settings`, {signal: AbortSignal.timeout(3000)})
		.then((response: Response) => response.json())
		.then((settings: any) => {
			let hostname: string = (''+ (settings?.device?.hostname ?? '')).trim();
			return hostname || null;
		})
		.catch((e: any) => {
			log(`errore in getShellyGen1Id: lettura di /settings di ${ ip }`);
			log(e);
			return null;
		})
);

// Gen1: accende o spegne il relè <id> (GET /relay/<id>?turn=on|off)
export const setShellyGen1Relay = (
	ip: string,
	id: number,
	on: boolean
): Promise<unknown> => (
	fetch(`http://${ ip }/relay/${ id }?turn=${ on ? 'on' : 'off' }`, {signal: AbortSignal.timeout(3000)})
		.then((response: Response) => response.json())
		.catch((e: any) => {
			log(`errore in setShellyGen1Relay: relay${ id } on=${ on } su ${ ip }`);
			log(e);
			return Promise.reject(e);
		})
);

// Gen1 a batteria: attende il risveglio (pulsante premuto) interrogando /shelly ogni 2 secondi.
// true appena risponde, false allo scadere di timeoutMs
export const waitForShellyGen1Awake = (ip: string, timeoutMs: number): Promise<boolean> => {
	
	let deadline: number = Date.now() + timeoutMs;
	
	let attempt = (): Promise<boolean> => (
		fetch(`http://${ ip }/shelly`, {signal: AbortSignal.timeout(1500)})
			.then((response: Response) => response.ok)
			.catch((e: any) => {
				log(`errore in waitForShellyGen1Awake: ${ ip } ancora addormentato`);
				log(e?.cause?.code ?? e?.name);
				return false;
			})
			.then((awake: boolean) => {
				if( awake || Date.now() >= deadline ) {
					return awake;
				}
				return new Promise<boolean>((resolve: (awake: Promise<boolean>) => void) => {
					setTimeout(() => resolve(attempt()), 2000);
				});
			})
	);
	
	return attempt();
};

// Gen1: disattiva il cloud (esclude l'MQTT), imposta broker, credenziali e mqtt_id = id del dispositivo
// (topic shellies/<id>/...) e riavvia per applicarli. L'API Gen1 vuole i valori nell'URL: l'URL non va mai
// nei log perché contiene la password. Restituisce le impostazioni MQTT applicate, senza password
export const configureShellyGen1Mqtt = (ip: string, mqttID: string): Promise<Record<string, unknown>> => {
	
	let settings = new URLSearchParams({
		mqtt_enable: 'true',
		mqtt_server: requireEnvironmentVariable('LIPARIOS_MQTT_ADVERTISED_HOST') + ':' + requireEnvironmentVariable('LIPARIOS_MQTT_PORT'),
		mqtt_user: requireEnvironmentVariable('LIPARIOS_SHELLY_MQTT_USERNAME'),
		mqtt_pass: requireEnvironmentVariable('LIPARIOS_SHELLY_MQTT_PASSWORD'),
		mqtt_id: mqttID
	});
	
	return (
		fetch(`http://${ ip }/settings/cloud?enabled=false`, {signal: AbortSignal.timeout(3000)})
			.then(() => fetch(`http://${ ip }/settings?${ settings.toString() }`, {signal: AbortSignal.timeout(3000)}))
			.then((response: Response) => response.json())
			.then((result: any) => Promise.all([
				{
					enable: result?.mqtt?.enable ?? null,
					server: result?.mqtt?.server ?? null,
					user: result?.mqtt?.user ?? null,
					id: result?.mqtt?.id ?? null
				},
				fetch(`http://${ ip }/reboot`, {signal: AbortSignal.timeout(3000)})
			]))
			.then(([mqttSettings]: [Record<string, unknown>, Response]) => mqttSettings)
			.catch((e: any) => {
				// solo nome e codice: il messaggio di un errore di fetch può riportare l'URL con la password
				log(`errore in configureShellyGen1Mqtt: configurazione MQTT di ${ ip }`);
				log(e?.name, e?.cause?.code);
				return Promise.reject(new Error(`Configurazione MQTT dello Shelly ${ ip } non riuscita`));
			})
	);
};

export const rebootShelly = (
	ip: string
): Promise<null> => (
	postShellyRpc<null>(
		ip,
		'Shelly.Reboot',
		{}
	)
);
