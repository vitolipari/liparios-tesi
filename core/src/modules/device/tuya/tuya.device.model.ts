import {DeviceFamilyType} from "../device.model";

/**
 * Tipo di un data point Tuya, così come dichiarato dal thing model.
 * `value` è l'unico numerico e l'unico a cui si applica lo `scale`.
 */
export type TuyaDataPointType =
	| 'value'
	| 'bool'
	| 'enum'
	| 'string'
	| 'raw'
	| 'bitmap';

/**
 * Definizioni dei data point, indicizzate per `code`, ricavate da
 * `/v2.0/cloud/thing/{id}/model`.
 *
 * È l'equivalente Tuya di `ShellyConfigSnapshot`: descrive che cosa il
 * dispositivo sa fare, non che cosa sta facendo adesso.
 */
export type TuyaThingModel = Record<string, {
	dpId: number;
	type: TuyaDataPointType;
	scale: number;
	unit: string | null;
	min: number | null;
	max: number | null;
	range: string[] | null;
	writable: boolean;
}>;

/**
 * Valori correnti indicizzati per `code`, da
 * `/v2.0/cloud/thing/{id}/shadow/properties`, fusi con lo `scale` del thing
 * model.
 *
 * La fusione è necessaria perché il resolver dei canali riceve solo
 * `(channel, snapshot)` e lo `scale` vive nel modello, non nelle properties:
 * senza di essa non avrebbe modo di riportare `306` a `30,6`.
 *
 * `time` è l'istante in cui il DISPOSITIVO ha riportato quel singolo dato,
 * non quello della lettura: su un sensore che riporta di rado i due valori
 * divergono anche di ore.
 */
export type TuyaStatusSnapshot = Record<string, {
	dpId: number;
	type: TuyaDataPointType;
	value: unknown;
	scale: number;
	time: number;
}>;

/**
 * Voce dell'elenco dei dispositivi associati all'account app, usata dalla
 * discovery cloud-first della PWA. Volutamente ridotta: `local_key`, `uid`,
 * `owner_id` e `uuid` restituiti da Tuya non escono dal Core.
 */
export type TuyaCloudDevice = {
	id: string;
	name: string;
	productId: string;
	productName: string;
	category: string;
	online: boolean;
};

export type TuyaFamilyType = DeviceFamilyType & {
	id: number | string;
	localKey: number | string | null | undefined;
	config: TuyaThingModel;
	status: TuyaStatusSnapshot;
}
