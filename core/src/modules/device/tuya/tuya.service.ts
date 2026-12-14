import {DeviceCatalogItem, DeviceType} from "../device.model";
import {deviceTypeToEntities} from "../device.mapper";
import {persistDeviceEntities} from "../device.repository";
import {refreshDeviceInCache} from "../device.cache";
import {applyDeviceStatusSnapshot} from "../device.utils";
import {TuyaFamilyType} from "./tuya.device.model";
import {canonicalMac, log} from "../../../utils/utils";
import {
	applyTuyaReportTimes,
	getTuyaFactoryInfos,
	getTuyaFullConfigAndStatus,
	listTuyaAccountDevices,
	readTuyaChannelStatus,
	readTuyaSignalStatus
} from "./tuya.sdk";

// Registra un dispositivo Tuya dell'account cloud: legge thing model e valori, salva in transazione
// e mette in cache solo dopo il commit. Niente MQTT: Tuya si legge dal cloud, la cache non ha un id MQTT.
// Basta uno fra Tuya Device ID (`hardware.id`, l'«ID virtuale» dell'app) e MAC: l'altro si ricava dal cloud.
export const addNewTuyaDevice = (data: DeviceType, catalogItem: DeviceCatalogItem): Promise<DeviceType> => {

	// il Tuya Device ID è l'external_id dell'hardware; VOID_TUYA_FAMILY della PWA ha id 0, cioè assente
	const hardwareId = String((data.hardware as TuyaFamilyType)?.id ?? '').trim();
	const tuyaDeviceId = hardwareId === '0' ? '' : hardwareId;
	const mac = canonicalMac(String(data.mac ?? '')) ?? '';

	if (!tuyaDeviceId && !mac) {
		return Promise.reject(new Error('Serve almeno uno fra Tuya Device ID (hardware.id) e MAC valido'));
	}

	return (

		// identità: con entrambi i valori non serve il cloud, altrimenti si ricava quello mancante --------------
		(
			tuyaDeviceId && mac
				? Promise.resolve({id: tuyaDeviceId, mac})
				: tuyaDeviceId
					// solo ID: il MAC è un dato in più, se il cloud non lo dà si registra senza
					? getTuyaFactoryInfos([tuyaDeviceId])
						.then(infos => ({
							id: tuyaDeviceId,
							mac: canonicalMac(infos[0]?.mac ?? '') ?? ''
						}))
						.catch((e: any) => {
							log('errore in addNewTuyaDevice: lettura del MAC dal Tuya Device ID, si registra senza MAC');
							log(e);
							return {id: tuyaDeviceId, mac: ''};
						})
					// solo MAC: si cerca fra i dispositivi dell'account quello con lo stesso MAC
					: listTuyaAccountDevices()
						.then(devices => getTuyaFactoryInfos(devices.map(device => device.id)))
						.then(infos => {
							const found = infos.find(info => canonicalMac(info.mac) === mac);

							if (!found) {
								return Promise.reject(new Error(`Nessun dispositivo dell'account Tuya ha il MAC ${mac}`));
							}

							return {id: found.id, mac};
						})
						.catch((e: any) => {
							log('errore in addNewTuyaDevice: ricerca del Tuya Device ID dal MAC');
							log(e);
							return Promise.reject(e);
						})
		)

			// presa dei valori dal cloud ---------------------------------------------------------------------------
			.then(identity => Promise.all([identity, getTuyaFullConfigAndStatus(identity.id)]))

			// mappatura e salvataggio transazionale --------------------------------------------------------------------
			.then(([identity, configAndStatus]) => {
				const dataPack: DeviceType = {
					...data,
					mac: identity.mac,
					hardware: {
						...(data.hardware as TuyaFamilyType),
						id: identity.id,
						localKey: null,     // la local key non entra nel DeviceType
						config: configAndStatus.config,
						status: configAndStatus.status
					} as TuyaFamilyType,
					signalStatus: readTuyaSignalStatus(configAndStatus.status)
				};

				const entities = deviceTypeToEntities(
					dataPack,
					catalogItem
				);
				const normalizedDevice = applyTuyaReportTimes(
					applyDeviceStatusSnapshot(
						dataPack,
						entities.channels,
						configAndStatus.status,
						configAndStatus.lastReadAt,
						readTuyaChannelStatus
					),
					entities.channels,
					configAndStatus.status,
					configAndStatus.lastReadAt
				);

				return Promise.all([normalizedDevice, persistDeviceEntities(entities)]);
			})

			// Salvataggio nella cache soltanto dopo il commit -----------------------------------------------------------
			.then(([normalizedDevice, deviceId]) => {
				const dataPack: DeviceType = {
					...normalizedDevice,
					id: deviceId
				};

				refreshDeviceInCache(dataPack);

				return dataPack;
			})

			.catch((e: any) => {
				log('errore in addNewTuyaDevice');
				log(e);
				return Promise.reject(e);
			})

	)

}
