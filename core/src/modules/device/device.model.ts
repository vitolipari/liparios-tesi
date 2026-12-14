import {ShellyDeviceIdentity} from "./shelly/shelly.device.models";

export type DeviceProtocol = 'matter' | 'shelly' | 'tuya' | 'bluetooth' | 'remotenow' | 'manual';

export type DeviceCategoryId = 'ACTUATOR' | 'SENSOR' | 'SENSOR_ACTUATOR';

export interface DiscoveredDevice {
	discoveryId: string;
	protocol: DeviceProtocol;
	integration: string;
	externalId: string;
	name: string;
	address: string | null;
	matterNodeId: string | null;
	detectedDeviceType: string | null;
	vendorId: number | null;
	productId: number | null;
	commissionable: boolean;
	alreadyCommissioned: boolean;
	reachable: boolean | null;
	pairingHint: number | null;
	pairingInstructions: string | null;
}

export interface DeviceCategoryDefinition {
	id: DeviceCategoryId;
	name: string;
	description: string | null;
}

export interface DeviceTypeDefinition {
	id: string;
	name: string;
	category: DeviceCategoryId;
	description: string | null;
}

export interface DeviceUsageDefinition {
	id: string;
	name: string;
	description: string | null;
}

export interface DeviceTaxonomy {
	categories: DeviceCategoryDefinition[];
	types: DeviceTypeDefinition[];
	usages: DeviceUsageDefinition[];
}

export interface DeviceCatalogItem {
	id: string;
	name: string;
	svgIcon: string | null;
	emojIcon: string | null;
	imgIcon: string | null;
	description: string | null;
	source: 'USAGE' | 'TYPE';
	usage: string | null;
	compatibleTypes: string[];
}

export interface MatterIntegrationStatus {
	id: 'matter';
	enabled: boolean;
	ready: boolean;
	commissioningOverIp: boolean;
	commissioningOverBle: boolean;
	reason: string | null;
}

export type CommissioningJobStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';

export interface CommissioningJob {
	id: string;
	status: CommissioningJobStatus;
	createdAt: string;
	updatedAt: string;
	device?: DiscoveredDevice;
	error?: string;
}

export interface CommissionMatterInput {
	pairingCode: string;
	name?: string;
	place?: string | null;
	description?: string | null;
}



// dallo schema

export type DeviceFamilyType = {
	id: number | string;
	name: string;
	gen: string | number;
	config: any;
	status: any;
}



// associazione Matter del dispositivo (tabella device_matter): mode NATIVE o BRIDGED;
// nodeID e fabricID solo per i nodi nativi, bridgeEndpiontIDs per gli endpoint del Bridge LipariOS
export type MatterType = {
	id: number | string;
	mode: string;
	nodeID: number | string;
	fabricID: number | string;
	endpiontIDs: Array<number | string | boolean | null>;
	bridgeEndpiontIDs: Array<number | string | boolean | null>;
}


export type DeviceTipology = {
	id: number | string;
	name: string;
	description: string;
}

export type DeviceCategory = {
	id: number | string;
	name: string;
	description: string;
}

export type ZoneType = {
	id: number | string;
	name: string;
	picture: string;
	device_list: string; // as id list
	on_map?: string;
}

export type DeviceType = {
	id: number | string;
	family: string;
	hardware: DeviceFamilyType;
	productName: string;
	model: string;
	matter: MatterType | null;
	name: string;
	ip: string;
	mac: string;
	where: ZoneType[];
	onMap: string;
	description: string;
	signalStatus: number;
	cloud: string;
	firmware: string;
	updateAvailability: any,
	hostName: string;
	availability: string;
	catalogItemId: string;
	type: DeviceTipology;
	category: DeviceCategory;
	svgIcon: string;
	emoj: string;
	imgIcon: string;
	picture: string;
	channel: string[];
	status: Array<number | string | boolean | null>;
	lastTime: Array<number | string | null>;
	battery: number | string | null | undefined;
}

export type ActuatorType = DeviceType & {}

export type SensorType = DeviceType & {
	unit: string[] | null;
	value: Array<number | string | boolean | null>;
	minThreshold: Array<number | string | boolean | null>;
	maxThreshold: Array<number | string | boolean | null>;
}

export type SensorActuatorType = ActuatorType & SensorType & {}

export type ClimaType = ActuatorType & {
	mode: string;
	temperature: number;
	fan: number | string;
	airFlowVertical: number | string;
	airFlowHorizontal: number | string;
}

export type SwitchType = ActuatorType & {}

export type DimmerType = ActuatorType & {}

export type CurtainType = ActuatorType & {
	movement: string;
	targetPosition: number;
}

export type TVType = ActuatorType & {
	volume: number | string;
	input: number | string;
	app: number | string;
}

export type MeteredSwitchType = SensorActuatorType & {}
export type MeteredDimmerType = SensorActuatorType & {}
export type MeteredCurtainType = SensorActuatorType & CurtainType & {}
// tapparella comandata a impulsi attraverso il relè del motore: senza posizione
export type RelayCurtainType = ActuatorType & {}
export type MeteredRelayCurtainType = SensorActuatorType & {}

export type TermostateType = SensorActuatorType & {
	mode: string;
	temperature: number;
}

export type PowerMeterType = SensorActuatorType & {}

export type AirConditionerType = ClimaType & {}

export type RobotVacuumType = ActuatorType & {}


export type TemperatureHumiditySensor = SensorType & {}

export type LightSensor = SensorType & {}

export type MovementSensor = SensorType & {}

export type WaterLevelSensor = SensorType & {}

export type BinaryStateSensor = SensorType & {}

export type SolarSystemMonitorType = SensorType & {}


export type DeviceSmallType = {
	id: number | string;
	family: string;
	name: string;
	ip: string;
	mac: string;
	where: ZoneType[];
	signalStatus: number;
	catalogItemId: string;
	type: DeviceTipology;
	category: DeviceCategory;
	svgIcon: string;
	emoj: string;
	imgIcon: string;
	channel: string[];
	status: Array<number | string | boolean | null>;
	lastTime: Array<number | string | null>;
}

export type NetworkServiceIdentity = {
	port: number;
	protocol: string;
	name: string | null;
	product: string | null;
	version: string | null;
	extraInfo: string | null;
	hostname: string | null;
	tunnel: string | null;
	deviceType: string | null;
	operatingSystem: string | null;
	cpe: string[];
	httpTitle: string | null;
};


export type NetworkIdentity = {
	ip: string;
	mac: string;
	vendor: string | null;
	privateMac: boolean;
	deviceManufacturer: string | null;
	productName: string | null;
	hostname: string | null;
	deviceType: string | null;
	operatingSystem: string | null;
	httpTitle: string | null;
	identificationSource: "shelly-api" | "hardware-cpe" | "service-detection" | "http-title" | null;
	shelly: ShellyDeviceIdentity | null;
	services: NetworkServiceIdentity[];
};
