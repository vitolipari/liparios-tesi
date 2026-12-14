/* Tuya SDK — chiamate di dominio ========================================================================================
https://developer.tuya.com/en/docs/cloud/

Questo file sta a `tuya.cloud.ts` come `shelly.sdk.ts` sta alla `fetch` nuda:
qui vivono gli endpoint e la loro interpretazione, mentre firma, token e data
center restano invisibili. L'unica funzione di trasporto usata è `tuyaRequest`.

ENDPOINT — verificati sul dispositivo reale «T & H Sensor»:

  identità        GET /v1.0/iot-03/devices/{id}
  definizioni     GET /v2.0/cloud/thing/{id}/model
  valori          GET /v2.0/cloud/thing/{id}/shadow/properties
  elenco account  GET /v1.0/iot-01/associated-users/devices

Le API `iot-03` per specification e status NON sono utilizzabili: servono solo
il set di istruzioni standard della categoria, e per un dispositivo che dichiara
una categoria diversa dalla propria funzione rispondono vuote senza errore. Il
sensore T&H è dichiarato `tdq` (Breaker) ed espone data point non standard per
quella categoria: `specification` restituisce il solo `category` e `status` un
array vuoto. Le API thing model v2.0 non hanno questo limite.
*/

import {isRecord, log} from '../../../utils/utils';
import {DeviceType} from '../device.model';
import {DeviceChannelStatusRead, DeviceStatusChannel} from '../device.utils';
import {tuyaPath, tuyaRequest} from './tuya.cloud';
import {
	TuyaCloudDevice,
	TuyaDataPointType,
	TuyaStatusSnapshot,
	TuyaThingModel
} from './tuya.device.model';


/* Identità ============================================================================================================ */

export const getTuyaDevice = (
	deviceId: string
): Promise<Record<string, unknown>> => (
	tuyaRequest<Record<string, unknown>>(
		'GET',
		`/v1.0/iot-03/devices/${encodeURIComponent(deviceId)}`
	)
);

const optionalText = (value: unknown): string => (
	typeof value === 'string' ? value : ''
);

export const listTuyaAccountDevices = (): Promise<TuyaCloudDevice[]> => (
	tuyaRequest<unknown>(
		'GET',
		tuyaPath('/v1.0/iot-01/associated-users/devices', {size: 100})
	)
		.then(result => {
			const devices = isRecord(result) && Array.isArray(result.devices)
				? result.devices
				: [];

			return devices
				.filter(isRecord)
				.map((device): TuyaCloudDevice => ({
					id: optionalText(device.id),
					name: optionalText(device.name),
					productId: optionalText(device.product_id),
					productName: optionalText(device.product_name),
					category: optionalText(device.category),
					online: device.online === true
				}))
				.filter(device => device.id !== '');
		})
);


/**
 * MAC dei dispositivi dalle informazioni di fabbrica, a blocchi di 20 ID (limite
 * dell'endpoint). La query è scritta a mano: `tuyaPath` codificherebbe la virgola
 * in `%2C` e il cloud risponde «sign invalid» quando il percorso firmato contiene
 * caratteri codificati (provato il 18/10 con un MAC al posto dell'ID).
 */
export const getTuyaFactoryInfos = (
	deviceIds: string[]
): Promise<{id: string; mac: string}[]> => (
	Promise.all(
		Array.from(
			{length: Math.ceil(deviceIds.length / 20)},
			(_, index) => deviceIds.slice(index * 20, index * 20 + 20)
		)
			.map(chunk => (
				tuyaRequest<unknown>(
					'GET',
					`/v1.0/iot-03/devices/factory-infos?device_ids=${chunk.join(',')}`
				)
			))
	)
		.then(results => (
			results
				.flatMap(result => Array.isArray(result) ? result : [])
				.filter(isRecord)
				.map(info => ({
					id: optionalText(info.id),
					mac: optionalText(info.mac)
				}))
		))
		.catch((e: any) => {
			log('errore in getTuyaFactoryInfos');
			log(e);
			return Promise.reject(e);
		})
);


/* Thing model ========================================================================================================= */

const TUYA_DATA_POINT_TYPES: TuyaDataPointType[] = [
	'value', 'bool', 'enum', 'string', 'raw', 'bitmap'
];

const dataPointType = (value: unknown): TuyaDataPointType => {
	const candidate = typeof value === 'string'
		? value.toLowerCase()
		: '';

	return TUYA_DATA_POINT_TYPES.includes(candidate as TuyaDataPointType)
		? candidate as TuyaDataPointType
		: 'string';
};

const optionalNumber = (value: unknown): number | null => (
	typeof value === 'number' && Number.isFinite(value)
		? value
		: null
);

/**
 * `/v2.0/cloud/thing/{id}/model` restituisce il modello come STRINGA JSON
 * dentro il campo `model`: serve un secondo parse. Le proprietà sono raccolte
 * per servizio, e vanno appiattite.
 */
const parseThingModel = (payload: unknown): TuyaThingModel => {
	if (!isRecord(payload) || typeof payload.model !== 'string') return {};

	let decoded: unknown;

	try {
		decoded = JSON.parse(payload.model);
	} catch {
		return {};
	}

	if (!isRecord(decoded) || !Array.isArray(decoded.services)) return {};

	const model: TuyaThingModel = {};

	decoded.services
		.filter(isRecord)
		.forEach(service => {
			if (!Array.isArray(service.properties)) return;

			service.properties
				.filter(isRecord)
				.forEach(property => {
					const code = optionalText(property.code);
					if (!code) return;

					const typeSpec = isRecord(property.typeSpec)
						? property.typeSpec
						: {};

					model[code] = {
						dpId: optionalNumber(property.abilityId) ?? 0,
						type: dataPointType(typeSpec.type),
						scale: optionalNumber(typeSpec.scale) ?? 0,
						unit: typeof typeSpec.unit === 'string' ? typeSpec.unit : null,
						min: optionalNumber(typeSpec.min),
						max: optionalNumber(typeSpec.max),
						range: Array.isArray(typeSpec.range)
							? typeSpec.range.filter((entry: unknown): entry is string => (
								typeof entry === 'string'
							))
							: null,
						// accessMode: 'ro' | 'wo' | 'rw'
						writable: optionalText(property.accessMode).includes('w')
					};
				});
		});

	return model;
};

export const getTuyaThingModel = (
	deviceId: string
): Promise<TuyaThingModel> => (
	tuyaRequest<unknown>(
		'GET',
		`/v2.0/cloud/thing/${encodeURIComponent(deviceId)}/model`
	)
		.then(parseThingModel)
);


/* Valori correnti ===================================================================================================== */

const parseThingProperties = (
	payload: unknown,
	model: TuyaThingModel
): TuyaStatusSnapshot => {
	if (!isRecord(payload) || !Array.isArray(payload.properties)) return {};

	const snapshot: TuyaStatusSnapshot = {};

	payload.properties
		.filter(isRecord)
		.forEach(property => {
			const code = optionalText(property.code);
			if (!code) return;

			const definition = model[code];

			snapshot[code] = {
				dpId: optionalNumber(property.dp_id) ?? definition?.dpId ?? 0,
				type: definition?.type ?? dataPointType(property.type),
				value: property.value,
				scale: definition?.scale ?? 0,
				// istante del report del dispositivo, non della lettura
				time: optionalNumber(property.time) ?? 0
			};
		});

	return snapshot;
};

export const getTuyaThingProperties = (
	deviceId: string,
	model: TuyaThingModel
): Promise<TuyaStatusSnapshot> => (
	tuyaRequest<unknown>(
		'GET',
		`/v2.0/cloud/thing/${encodeURIComponent(deviceId)}/shadow/properties`
	)
		.then(payload => parseThingProperties(payload, model))
);

// invia al dispositivo i data point indicati per `code` (es. {Power: true}); secondo la documentazione Tuya
// `properties` è una stringa JSON, non un oggetto
export const setTuyaProperties = (
	deviceId: string,
	properties: Record<string, unknown>
): Promise<unknown> => (
	tuyaRequest<unknown>(
		'POST',
		`/v2.0/cloud/thing/${encodeURIComponent(deviceId)}/shadow/properties/issue`,
		{properties: JSON.stringify(properties)}
	)
		.then((result: unknown) => result)
		.catch((e: any) => {
			log(`errore in setTuyaProperties: dispositivo ${deviceId}`);
			log(e);
			return Promise.reject(e);
		})
);

/**
 * Omologo di `getShellyFullConfigAndStatus`: la prima chiamata che
 * `addNewTuyaDevice` esegue. Il modello va letto per primo perché lo `scale`
 * che porta serve a interpretare i valori.
 */
export const getTuyaFullConfigAndStatus = (
	deviceId: string
): Promise<{
	config: TuyaThingModel;
	status: TuyaStatusSnapshot;
	lastReadAt: number;
}> => (
	getTuyaThingModel(deviceId)
		.then(config => (
			getTuyaThingProperties(deviceId, config)
				.then(status => ({
					config,
					status,
					lastReadAt: Date.now()
				}))
		))
);


/* Resolver dei canali ================================================================================================= */

const isStatusSnapshot = (value: unknown): value is TuyaStatusSnapshot => (
	isRecord(value)
);

/**
 * Estrae il valore di un canale dallo snapshot Tuya.
 *
 * `vendorComponent` resta inutilizzato: Tuya non ha il componente indicizzato
 * di Shelly, e il canale è individuato dal solo `vendorProperty`, che contiene
 * il `code` del data point.
 *
 * Lo `scale` è per singolo data point e non per dispositivo: sullo stesso
 * sensore la temperatura ha `scale: 1` e l'umidità `scale: 0`. Applicarne uno
 * fisso darebbe 6,1 % di umidità o 306 °C di temperatura.
 */
export const readTuyaChannelStatus = (
	channel: DeviceStatusChannel,
	statusSnapshot: unknown
): DeviceChannelStatusRead => {
	if (!channel.vendorProperty || !isStatusSnapshot(statusSnapshot)) {
		return {found: false};
	}

	const dataPoint = statusSnapshot[channel.vendorProperty];

	if (!isRecord(dataPoint)) return {found: false};

	const value = dataPoint.value;

	if (dataPoint.type !== 'value') {
		return {found: true, value};
	}

	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return {found: false};
	}

	const scale = typeof dataPoint.scale === 'number'
		&& Number.isFinite(dataPoint.scale)
		&& dataPoint.scale > 0
		? dataPoint.scale
		: 0;

	return {
		found: true,
		value: scale === 0
			? value
			: value / Math.pow(10, scale)
	};
};

/**
 * Dopo `applyDeviceStatusSnapshot`: nei canali aggiornati da questa lettura, `lastTime` passa
 * dall'istante della lettura a quello del report del data point. Il sensore riporta di rado, anche
 * ogni tre ore: l'istante della lettura farebbe sembrare recente un valore vecchio.
 */
export const applyTuyaReportTimes = (
	device: DeviceType,
	channels: DeviceStatusChannel[],
	statusSnapshot: TuyaStatusSnapshot,
	readAt: number
): DeviceType => {
	const codeByChannel = new Map(
		channels.map(channel => [channel.channelKey, channel.vendorProperty])
	);

	return {
		...device,
		lastTime: device.lastTime.map((time, index) => {
			const code = codeByChannel.get(device.channel[index]);
			const reportedAt = code ? statusSnapshot[code]?.time : 0;

			// un canale non aggiornato ora conserva il suo lastTime precedente
			return time === readAt && reportedAt ? reportedAt : time;
		})
	};
};

/**
 * Valore usato quando l'RSSI non è disponibile, con lo stesso significato di
 * `SHELLY_SIGNAL_UNKNOWN`: `0` non è una misura ottenibile e resta riservato a
 * «non letto». La PWA lo riconosce come falsy.
 */
export const TUYA_SIGNAL_UNKNOWN: number = 0;

/**
 * Il cloud Tuya non espone l'RSSI dei dispositivi: nessuna delle risposte di
 * identità, thing model o shadow lo contiene. Il valore resta quindi sempre
 * «non letto».
 */
export const readTuyaSignalStatus = (
	_statusSnapshot: unknown
): number => TUYA_SIGNAL_UNKNOWN;
