/**
 * Modelli interni di persistenza del Core.
 *
 * Questi tipi rappresentano righe o proiezioni SQL e non fanno parte del
 * contratto HTTP esposto alla PWA. La traduzione verso DeviceType e i suoi
 * tipi derivati resta responsabilita del Core.
 */

export type DeviceChannelKind = 'STATE' | 'SETTING' | 'MEASUREMENT';

export type DeviceChannelValueType = 'BOOLEAN' | 'NUMBER' | 'STRING';

export type LogicalDeviceEntity = {
	id: number;
	name: string;
	description: string | null;
	functionalType: string | null;
	usage: string | null;
	onMap: string | null;
};

export type DeviceHardwareEntity = {
	id: number;
	family: string;
	integration: string;
	externalId: string;
	mac: string | null;
	model: string | null;
	generation: number | null;
	lastKnownAddress: string | null;
	firmware: string | null;
	productName: string | null;
	hostName: string | null;
	createdAt: string;
	updatedAt: string;
};

export type DeviceHardwareBindingEntity = {
	deviceId: number;
	hardwareId: number;
	component: string | null;
	createdAt: string;
	updatedAt: string;
};

export type DeviceChannelEntity = {
	id: number;
	deviceId: number;
	position: number;
	channelKey: string;
	kind: DeviceChannelKind;
	valueType: DeviceChannelValueType;
	unit: string | null;
	readable: boolean;
	writable: boolean;
	vendorComponent: string | null;
	vendorProperty: string | null;
	minValueJson: string | null;
	maxValueJson: string | null;
	createdAt: string;
	updatedAt: string;
};


/**
 * Insieme delle Entity necessarie a una scrittura transazionale.
 *
 * Non rappresenta un dispositivo candidato o un nuovo modello di dominio:
 * contiene esclusivamente i dati persistenti ottenuti dal DeviceType.
 */
export type DeviceEntityWriteSet = {
	logicalDevice: Omit<LogicalDeviceEntity, 'id'>;
	hardware: Omit<
		DeviceHardwareEntity,
		'id' | 'createdAt' | 'updatedAt'
	>;
	binding: Pick<DeviceHardwareBindingEntity, 'component'>;
	channels: Array<
		Omit<
			DeviceChannelEntity,
			'id' | 'deviceId' | 'createdAt' | 'updatedAt'
		>
	>;
	// solo per i nodi Matter nativi: riga di device_matter salvata nella stessa transazione
	matter?: {
		fabricId: string | null;
		nodeId: string;
		endpointIdsJson: string;
	};
};

/**
 * Riga di get-device-list.sql: un dispositivo con tipo, categoria e zona già
 * risolti dalla query. Tipo e categoria sono null se mancano nella tassonomia.
 */
export type DeviceListRow = {
	id: number;
	name: string;
	description: string | null;
	functionalType: string | null;
	usage: string | null;
	onMap: string | null;
	family: string;
	integration: string;
	externalId: string;
	mac: string | null;
	model: string | null;
	generation: number | null;
	ip: string | null;
	firmware: string | null;
	productName: string | null;
	hostName: string | null;
	typeId: string | null;
	typeName: string | null;
	typeDescription: string | null;
	typeCategory: string | null;
	categoryId: string | null;
	categoryName: string | null;
	categoryDescription: string | null;
	// riga di device_matter, tutto null se il dispositivo non ha un'associazione Matter
	matterMode: string | null;
	matterFabricId: string | null;
	matterNodeId: string | null;
	matterEndpointIdsJson: string | null;
	matterBridgeEndpointIdsJson: string | null;
	// array JSON di ZoneType: le zone che hanno l'id del dispositivo in device_list
	zonesJson: string;
	// array JSON di DeviceListChannel, già ordinato per posizione
	channelsJson: string;
};

export type DeviceListChannel = Pick<
	DeviceChannelEntity,
	| 'position'
	| 'channelKey'
	| 'kind'
	| 'valueType'
	| 'unit'
	| 'readable'
	| 'vendorComponent'
	| 'vendorProperty'
	| 'minValueJson'
	| 'maxValueJson'
>;

// riga di storical_device_data con la chiave del canale: valore in JSON, istante della misura in millisecondi,
// slot del timer (events_timers.id) o scenario che hanno causato il cambio di stato, origine riportata dal
// dispositivo (Shelly: HTTP_in, switch, SHC, ...) e comando di LipariOS che lo ha causato (POWER:ON)
export type StoricalDeviceDataRow = {
	device: number;
	channelKey: string;
	value: string;
	timestamp: number;
	timer: number | null;
	scenario: number | null;
	origin: string | null;
	action: string | null;
};

// export type DeviceZoneEntity = {
// 	id: number;
// 	name: string;
// 	picture: string | null;
// };
