import {
	DeviceCatalogItem,
	DeviceType
} from '../device.model';

import {parseDeviceMqttTopic} from '../mqtt/topic';

import {
	ShellyFamilyType,
	ShellyMqttConfig,
	ShellyMqttConfigUpdate, ShellyMqttStatus
} from './shelly.device.models';
import {isRecord, log, requireEnvironmentVariable} from "../../../utils/utils";
import {getShellyFeatureConfig, getShellyFeatureStatus, rebootShelly, setShellyMqttConfig} from "./shelly.sdk";
import {waitForMqttDevicePresence} from "../mqtt/subscriber";

export const MQTT_ROUTES: Record<
	string,
	{
		primaryRole: 'actuator' | 'sensor';
		primaryFeature: string;
	}
> = {
	LAMP: {
		primaryRole: 'actuator',
		primaryFeature: 'light'
	},
	LED_STRIP: {
		primaryRole: 'actuator',
		primaryFeature: 'light'
	},
	SOCKET: {
		primaryRole: 'actuator',
		primaryFeature: 'socket'
	},
	FAN: {
		primaryRole: 'actuator',
		primaryFeature: 'fan'
	},
	VALVE: {
		primaryRole: 'actuator',
		primaryFeature: 'valve'
	},
	PUMP: {
		primaryRole: 'actuator',
		primaryFeature: 'pump'
	},
	IRRIGATION: {
		primaryRole: 'actuator',
		primaryFeature: 'irrigation'
	},
	CURTAIN: {
		primaryRole: 'actuator',
		primaryFeature: 'curtain'
	},
	MOTORIZED_CANOPY: {
		primaryRole: 'actuator',
		primaryFeature: 'canopy'
	},
	GATE: {
		primaryRole: 'actuator',
		primaryFeature: 'gate'
	},
	DOOR: {
		primaryRole: 'actuator',
		primaryFeature: 'door'
	},
	TV: {
		primaryRole: 'actuator',
		primaryFeature: 'tv'
	},
	AIR_CONDITIONER: {
		primaryRole: 'actuator',
		primaryFeature: 'climate'
	},
	THERMOSTAT: {
		primaryRole: 'actuator',
		primaryFeature: 'climate'
	},
	HEADPHONES: {
		primaryRole: 'actuator',
		primaryFeature: 'audio'
	},
	SPEAKER: {
		primaryRole: 'actuator',
		primaryFeature: 'audio'
	},
	GAME_CONSOLE: {
		primaryRole: 'actuator',
		primaryFeature: 'game-console'
	},
	PRINTER: {
		primaryRole: 'actuator',
		primaryFeature: 'printer'
	},
	THREE_D_PRINTER: {
		primaryRole: 'actuator',
		primaryFeature: 'three-d-printer'
	},
	MOVEMENT_SENSOR: {
		primaryRole: 'sensor',
		primaryFeature: 'movement'
	},
	TEMPERATURE_HUMIDITY_SENSOR: {
		primaryRole: 'sensor',
		primaryFeature: 'air'
	},
	LIGHT_SENSOR: {
		primaryRole: 'sensor',
		primaryFeature: 'luminosity'
	},
	WATER_LEVEL_SENSOR: {
		primaryRole: 'sensor',
		primaryFeature: 'water'
	},
	FIRE_SENSOR: {
		primaryRole: 'sensor',
		primaryFeature: 'fire'
	},
	ENERGY_METER: {
		primaryRole: 'sensor',
		primaryFeature: 'energy-consumption'
	},
	SOLAR_SYSTEM_MONITOR: {
		primaryRole: 'sensor',
		primaryFeature: 'energy-production'
	},
	CAR: {
		primaryRole: 'sensor',
		primaryFeature: 'vehicle'
	},
	ELECTRIC_CAR: {
		primaryRole: 'sensor',
		primaryFeature: 'vehicle'
	},
	MOTORCYCLE: {
		primaryRole: 'sensor',
		primaryFeature: 'vehicle'
	},
	ELECTRIC_SCOOTER: {
		primaryRole: 'sensor',
		primaryFeature: 'vehicle'
	},
	ELECTRIC_BICYCLE: {
		primaryRole: 'sensor',
		primaryFeature: 'vehicle'
	},
	GPS_TAG: {
		primaryRole: 'sensor',
		primaryFeature: 'location'
	},
	SMART_WATCH: {
		primaryRole: 'sensor',
		primaryFeature: 'wearable'
	},
	BINARY_STATE_SENSOR: {
		primaryRole: 'sensor',
		primaryFeature: 'binary-state'
	},
	ROBOT_VACUUM: {
		primaryRole: 'actuator',
		primaryFeature: 'cleaning'
	}
};

// prefisso delle rotte MQTT del dispositivo: base dall'ambiente, ruolo e funzione dal catalogo, id MQTT
export const shellyMqttTopicPrefix = (
	device: DeviceType,
	catalogItem: DeviceCatalogItem
): string => {
	const hardware = device.hardware as ShellyFamilyType;
	
	const mqttDeviceId = String(hardware.id).trim();
	const route = MQTT_ROUTES[catalogItem.id.toUpperCase()];
	
	if (!route) {
		throw new Error(
			`Routing MQTT non configurato per ${catalogItem.id}`
		);
	}
	
	const baseTopic = requireEnvironmentVariable(
		'LIPARIOS_SHELLY_MQTT_BASE_TOPIC'
	).replace(/^\/+|\/+$/g, '');
	
	return [
		baseTopic,
		route.primaryRole,
		route.primaryFeature,
		mqttDeviceId
	].join('/');
};

// all'avvio: un prefisso MQTT diverso da quello atteso (per esempio dopo un cambio di liparios.env) rende il
// dispositivo muto per il Core; si scrive solo nel log, il dispositivo non si tocca (Vito, 23/10)
export const checkShellyMqttTopicPrefix = (
	device: DeviceType,
	catalogItem: DeviceCatalogItem | undefined,
	currentConfig: unknown
): void => {
	
	let currentPrefix: unknown = isRecord(currentConfig) ? currentConfig.topic_prefix : undefined;
	if( !catalogItem ) {
		return;
	}
	if( typeof currentPrefix !== 'string' ) {
		return;
	}
	
	let expectedPrefix: string = '';
	try {
		expectedPrefix = shellyMqttTopicPrefix(device, catalogItem);
	}
	catch (e: any) {
		log(`errore in checkShellyMqttTopicPrefix: prefisso atteso non calcolabile per il dispositivo ${ device.id }`);
		log(e);
		return;
	}
	
	if( currentPrefix !== expectedPrefix ) {
		log(`prefisso MQTT diverso per il dispositivo ${ device.id }: atteso ${ expectedPrefix }, trovato ${ currentPrefix }`);
	}
};

export const buildShellyMqttConfig = (
	device: DeviceType,
	catalogItem: DeviceCatalogItem
): ShellyMqttConfigUpdate => {
	const hardware = device.hardware as ShellyFamilyType;
	
	const mqttDeviceId = String(hardware.id).trim();
	
	const host = requireEnvironmentVariable(
		'LIPARIOS_MQTT_ADVERTISED_HOST'
	);
	
	const port = Number(
		requireEnvironmentVariable('LIPARIOS_MQTT_PORT')
	);
	
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error(`Porta MQTT non valida: ${port}`);
	}
	
	const baseTopic = requireEnvironmentVariable(
		'LIPARIOS_SHELLY_MQTT_BASE_TOPIC'
	).replace(/^\/+|\/+$/g, '');
	
	const topicPrefix = shellyMqttTopicPrefix(device, catalogItem);
	
	const parsedTopic = parseDeviceMqttTopic(
		`${topicPrefix}/online`,
		baseTopic
	);
	
	if (!parsedTopic.ok) {
		throw new Error(parsedTopic.error);
	}
	
	return {
		enable: true,
		server: `${host}:${port}`,
		client_id: mqttDeviceId,
		user: requireEnvironmentVariable(
			'LIPARIOS_SHELLY_MQTT_USERNAME'
		),
		pass: requireEnvironmentVariable(
			'LIPARIOS_SHELLY_MQTT_PASSWORD'
		),
		ssl_ca: null,
		topic_prefix: topicPrefix,
		rpc_ntf: true,
		status_ntf: true,
		use_client_cert: false,
		enable_rpc: false,
		enable_control: false
	};
};

export const isShellyMqttConfigCurrent = (
	current: ShellyMqttConfig,
	desired: ShellyMqttConfigUpdate
): boolean => (
	current.enable === desired.enable &&
	current.server === desired.server &&
	(current.client_id ?? null) === (desired.client_id ?? null) &&
	current.user === desired.user &&
	current.ssl_ca === desired.ssl_ca &&
	current.topic_prefix === desired.topic_prefix &&
	current.rpc_ntf === desired.rpc_ntf &&
	current.status_ntf === desired.status_ntf &&
	current.use_client_cert === desired.use_client_cert &&
	current.enable_rpc === desired.enable_rpc &&
	current.enable_control === desired.enable_control
);




export type ConfigureShellyMqttResult = {
	device: DeviceType;
	mqttDeviceId: string;
	configurationApplied: boolean;
	rebootRequested: boolean;
};

export const configureShellyMqtt = (
	device: DeviceType,
	catalogItem: DeviceCatalogItem
): Promise<ConfigureShellyMqttResult> => {
	const hardware = device.hardware as ShellyFamilyType;
	const mqttDeviceId = String(hardware.id).trim();
	
	const desiredConfig = buildShellyMqttConfig(
		device,
		catalogItem
	);
	
	const currentConfig = hardware.config?.MQTT;
	const currentStatus = hardware.status?.MQTT;
	
	const configurationCurrent =
		currentConfig != null &&
		isShellyMqttConfigCurrent(
			currentConfig,
			desiredConfig
		);
	
	if (
		configurationCurrent &&
		currentStatus?.connected === true
	) {
		return Promise.resolve({
			device,
			mqttDeviceId,
			configurationApplied: false,
			rebootRequested: false
		});
	}
	
	return setShellyMqttConfig(
		device.ip,
		desiredConfig
	)
		.then(result => {
			if (!result.restart_required) {
				return {
					device,
					mqttDeviceId,
					configurationApplied: true,
					rebootRequested: false
				};
			}
			
			return rebootShelly(device.ip)
				.then(() => ({
					device,
					mqttDeviceId,
					configurationApplied: true,
					rebootRequested: true
				}));
		});
};


export const configureAndRefreshShellyMqtt = (
	device: DeviceType,
	catalogItem: DeviceCatalogItem
): Promise<DeviceType> => {
	const configurationStartedAt = Date.now();
	
	return configureShellyMqtt(
		device,
		catalogItem
	)
		.then(result => {
			if (!result.rebootRequested) {
			// if (!result.configurationApplied) {
				return result;
			}
			
			return waitForMqttDevicePresence(
				result.mqttDeviceId,
				configurationStartedAt
			)
				.then(() => result);
		})
		.then(result => (
			Promise.all([
					getShellyFeatureConfig(
						'MQTT',
						result.device.ip
					),
					getShellyFeatureStatus(
						'MQTT',
						result.device.ip
					)
				])
				.then(([
					       mqttConfig,
					       mqttStatus
				       ]) => {
					const hardware =
						result.device.hardware as ShellyFamilyType;
					
					result.device.hardware = {
						...hardware,
						config: {
							...hardware.config,
							MQTT: mqttConfig as ShellyMqttConfig
						},
						status: {
							...hardware.status,
							MQTT: mqttStatus as ShellyMqttStatus
						}
					};
					
					return result.device;
				})
		));
};
