import {
	loadQuery,
	executeScriptToDb,
	operateTransactionToDb,
	operateToDbByFile,
	readFromDbByFile, DatabaseOperation
} from '../../services/database';
import {
	DeviceCategoryDefinition,
	DeviceCatalogItem,
	DeviceCategoryId,
	DeviceTaxonomy,
	DeviceTypeDefinition,
	DeviceUsageDefinition
} from './device.model';
import {DeviceEntityWriteSet, DeviceListRow, StoricalDeviceDataRow} from "./device.entity";
import {getLastElementOr, log} from "../../utils/utils";
import {
	ADD_DEVICE_CHANNELS_SQL,
	ADD_DEVICE_HARDWARE_BINDING_SQL,
	ADD_DEVICE_HARDWARE_SQL,
	ADD_DEVICE_MATTER_SQL,
	ADD_DEVICE_SQL,
	ENSURE_DEVICE_PERSISTENCE_SQL,
	GET_DEVICE_CATALOG_SQL,
	GET_DEVICE_LIST_SQL,
	GET_DEVICE_ID_BY_HARDWARE_BINDING_SQL,
	GET_DEVICE_TAXONOMY_SQL, SEARCH_DEVICE_SQL,
	ADD_STORICAL_DEVICE_DATA_SQL,
	GET_LAST_STORICAL_DEVICE_DATA_SQL,
	DELETE_DEVICES_TIMERS_SQL,
	DELETE_DEVICES_HARDWARE_SQL,
	DELETE_DEVICES_ROOMS_SQL,
	DELETE_DEVICES_GROUPS_SQL,
	DELETE_DEVICES_SQL,
	UPDATE_DEVICE_SQL,
	ADD_DEVICE_ROOMS_SQL
} from './device.sql';

const nowIso = (): string => new Date().toISOString();

export const ensureDevicePersistence = (): Promise<void> => (
	loadQuery(ENSURE_DEVICE_PERSISTENCE_SQL)
		.then((query: string) => executeScriptToDb(query))
		.catch((e: any) => {
			log('errore in ensureDevicePersistence');
			log(e);
			return Promise.reject(e);
		})
);

// ricerca dei dispositivi, stessa riga dell'elenco; params ha tutti i @param di search-device.sql
export const searchDeviceQuery = (params: any): Promise<DeviceListRow[]> => (
	readFromDbByFile(SEARCH_DEVICE_SQL, params)
		.then((rows: DeviceListRow[]) => rows)
		.catch((e: any) => {
			log('errore in searchDeviceQuery: lettura di search-device.sql');
			log(e);
			return Promise.reject(e);
		})
);

// elenco dei dispositivi, una riga per dispositivo
export const listDeviceRows = (): Promise<DeviceListRow[]> => (
	readFromDbByFile(GET_DEVICE_LIST_SQL, {id: null, externalId: null})
		.then((rows: DeviceListRow[]) => rows)
		.catch((e: any) => {
			log('errore in listDeviceRows: lettura di get-device-list.sql');
			log(e);
			return Promise.reject(e);
		})
);

// riga di un solo dispositivo, null se l'id non esiste
export const getDeviceRowById = (
	deviceID: number | string
): Promise<DeviceListRow | null> => (
	readFromDbByFile(GET_DEVICE_LIST_SQL, {id: deviceID, externalId: null})
		.then((rows: DeviceListRow[]) => rows[0] ?? null)
		.catch((e: any) => {
			log('errore in getDeviceRowById: lettura di get-device-list.sql');
			log(e);
			return Promise.reject(e);
		})
);

type TaxonomyRow = {
	definitionKind: 'CATEGORY' | 'TYPE' | 'USAGE';
	id: string;
	name: string;
	category: DeviceCategoryId | null;
	description: string | null;
};

// categorie, tipi e usi arrivano dalla stessa query e qui li separo
export const getDeviceTaxonomy = (): Promise<DeviceTaxonomy> => (
	readFromDbByFile(GET_DEVICE_TAXONOMY_SQL)
		.then((rows: TaxonomyRow[]) => ({
			categories: rows
				.filter(row => row.definitionKind === 'CATEGORY')
				.map(({id, name, description}) => ({
					id: id as DeviceCategoryId,
					name,
					description
				}) satisfies DeviceCategoryDefinition),
			types: rows
				.filter(row => row.definitionKind === 'TYPE')
				.map(({id, name, category, description}) => ({
					id,
					name,
					category: category!,
					description
				}) satisfies DeviceTypeDefinition),
			usages: rows
				.filter(row => row.definitionKind === 'USAGE')
				.map(({id, name, description}) => ({id, name, description}) satisfies DeviceUsageDefinition)
		}))
		.catch((e: any) => {
			log('errore in getDeviceTaxonomy: lettura di get-device-taxonomy.sql');
			log(e);
			return Promise.reject(e);
		})
);

type CatalogRow = Omit<DeviceCatalogItem, 'id' | 'compatibleTypes'> & {
	catalogId: string;
	compatibleType: string;
};

// la query restituisce una riga per ogni tipo compatibile: le raggruppo per voce di catalogo
export const getDeviceCatalog = (): Promise<DeviceCatalogItem[]> => (
	readFromDbByFile(GET_DEVICE_CATALOG_SQL)
		.then((rows: CatalogRow[]) => {
			const items = new Map<string, DeviceCatalogItem>();
			for (const row of rows) {
				const item = items.get(row.catalogId) ?? {
					id: row.catalogId,
					name: row.name,
					svgIcon: row.svgIcon,
					emojIcon: row.emojIcon,
					imgIcon: row.imgIcon,
					description: row.description,
					source: row.source,
					usage: row.usage,
					compatibleTypes: []
				};
				item.compatibleTypes.push(row.compatibleType);
				items.set(row.catalogId, item);
			}
			return [...items.values()];
		})
		.catch((e: any) => {
			log('errore in getDeviceCatalog: lettura di get-device-catalog.sql');
			log(e);
			return Promise.reject(e);
		})
);



export const persistDeviceEntities = (
	entities: DeviceEntityWriteSet
): Promise<number> => {
	const {
		logicalDevice,
		hardware,
		binding,
		channels,
		matter
	} = entities;
	const timestamp = nowIso();
	const bindingIdentityParams = {
		integration: hardware.integration,
		externalId: hardware.externalId,
		component: binding.component
	};

	return (
		Promise.all([
			loadQuery(ADD_DEVICE_HARDWARE_SQL),
			loadQuery(ADD_DEVICE_SQL),
			loadQuery(ADD_DEVICE_HARDWARE_BINDING_SQL),
			loadQuery(ADD_DEVICE_CHANNELS_SQL),
			loadQuery(ADD_DEVICE_MATTER_SQL)
		] as const)
			.then(([hardwareSql, deviceSql, bindingSql, channelsSql, matterSql]) => {
				const operations: DatabaseOperation[] = [
					{
						sql: hardwareSql,
						params: {
							...hardware,
							createdAt: timestamp,
							updatedAt: timestamp
						}
					},
					{
						sql: deviceSql,
						params: {
							name: logicalDevice.name,
							description: logicalDevice.description,
							functionalType: logicalDevice.functionalType,
							usage: logicalDevice.usage,
							onMap: logicalDevice.onMap
						}
					},
					{
						sql: bindingSql,
						params: {
							...bindingIdentityParams,
							createdAt: timestamp,
							updatedAt: timestamp
						}
					},
					...channels.map((ch): DatabaseOperation => ({
						sql: channelsSql,
						params: {
							...bindingIdentityParams,
							...ch,
							readable: ch.readable ? 1 : 0,
							writable: ch.writable ? 1 : 0,
							createdAt: timestamp,
							updatedAt: timestamp
						}
					})),
					// nodo Matter nativo: la riga si lega al dispositivo con l'identità del binding
					...(matter ? [{
						sql: matterSql,
						params: {
							...bindingIdentityParams,
							device: null,
							mode: 'NATIVE',
							fabricId: matter.fabricId,
							nodeId: matter.nodeId,
							endpointIdsJson: matter.endpointIdsJson,
							bridgeEndpointIdsJson: null,
							createdAt: timestamp,
							updatedAt: timestamp
						}
					}] : [])
				];
				return operateTransactionToDb(operations);
			})
			.then(() => readFromDbByFile(
				GET_DEVICE_ID_BY_HARDWARE_BINDING_SQL,
				bindingIdentityParams
			))
			.then((rows: Array<{ id: number }>) => {
				const deviceId = Number(rows[0]?.id);

				if (!Number.isInteger(deviceId) || deviceId < 1) {
					throw new Error(
						'Dispositivo salvato ma identificativo non recuperabile'
					);
				}

				return deviceId;
			})
			.catch((e: any) => {
				log('errore in persistDeviceEntities: salvataggio del dispositivo');
				log(e);
				return Promise.reject(e);
			})
	);
};

// righe dei dispositivi logici collegati all'hardware con questo identificativo
// fisico: più di una se l'hardware ha più componenti (switch:0, switch:1, ...)
export const getDeviceByPhysicalId = (
	externalId: string | number
): Promise<DeviceListRow[]> => (
	readFromDbByFile(GET_DEVICE_LIST_SQL, {id: null, externalId: String(externalId)})
		.then((rows: DeviceListRow[]) => rows)
		.catch((e: any) => {
			log('errore in getDeviceByPhysicalId: lettura di get-device-list.sql');
			log(e);
			return Promise.reject(e);
		})
);

// endpoint pubblicati dal Bridge Matter per il dispositivo: crea l'associazione BRIDGED
// o aggiorna quella esistente, senza toccare modo e dati di un nodo NATIVE
export const saveDeviceBridgeEndpoints = (
	deviceId: number | string,
	bridgeEndpointIds: number[]
): Promise<void> => {
	const timestamp = nowIso();
	return (
		operateToDbByFile(ADD_DEVICE_MATTER_SQL, {
			device: Number(deviceId),
			integration: null,
			externalId: null,
			component: null,
			mode: 'BRIDGED',
			fabricId: null,
			nodeId: null,
			endpointIdsJson: null,
			bridgeEndpointIdsJson: JSON.stringify(bridgeEndpointIds),
			createdAt: timestamp,
			updatedAt: timestamp
		})
			.then(() => undefined)
			.catch((e: any) => {
				log(`errore in saveDeviceBridgeEndpoints: dispositivo ${deviceId}`);
				log(e);
				return Promise.reject(e);
			})
	);
};

// righe dello storico dei canali in una sola transazione; un canale non più presente non scrive nulla
export const addStoricalDeviceData = (rows: StoricalDeviceDataRow[]): Promise<void> => {
	
	if( rows.length === 0 ) {
		return Promise.resolve();
	}
	
	return (
		loadQuery(ADD_STORICAL_DEVICE_DATA_SQL)
			.then((query: string) => operateTransactionToDb(
				rows
					.map((row: StoricalDeviceDataRow) => ({sql: query, params: row}))
			))
			.then(() => undefined)
			.catch((e: any) => {
				log('errore in addStoricalDeviceData: scrittura di add-storical-device-data.sql');
				log(e);
				return Promise.reject(e);
			})
	);
};

// ultima riga dello storico di ogni canale, per ripopolare lo stato in cache all'avvio
export const getLastStoricalDeviceData = (): Promise<StoricalDeviceDataRow[]> => (
	readFromDbByFile(GET_LAST_STORICAL_DEVICE_DATA_SQL)
		.then((rows: StoricalDeviceDataRow[]) => rows)
		.catch((e: any) => {
			log('errore in getLastStoricalDeviceData: lettura di get-last-storical-device-data.sql');
			log(e);
			return Promise.reject(e);
		})
);

// elimina i dispositivi in una sola transazione e restituisce quanti ne ha eliminati: prima li toglie da timer,
// stanze e gruppi ed elimina il loro hardware, poi elimina i dispositivi; canali, binding, associazione Matter,
// storico, eventi e azioni degli scenari spariscono in cascata con le chiavi esterne
export const eraseDevices = (idList: number[]): Promise<number> => (
	
	Promise.all([
			DELETE_DEVICES_TIMERS_SQL,
			DELETE_DEVICES_HARDWARE_SQL,
			DELETE_DEVICES_ROOMS_SQL,
			DELETE_DEVICES_GROUPS_SQL,
			DELETE_DEVICES_SQL
		]
			.map((sqlFile: string) => loadQuery(sqlFile))
	)
		
		.then((queries: string[]) => operateTransactionToDb(
			queries.map((sql: string): DatabaseOperation => ({
				sql,
				params: {ids: JSON.stringify(idList)}
			}))
		))
		// l'ultimo risultato è la DELETE su devices
		.then((results: any[]) => results[results.length - 1].changes)
		.catch((e: any) => {
			log('errore in eraseDevices: transazione di eliminazione dei dispositivi');
			log(e);
			return Promise.reject(e);
		})
);

// modifica nome e uso del dispositivo e riscrive le sue stanze in una sola transazione: prima lo toglie da tutte
// (la stessa query dell'eliminazione), poi lo aggiunge a quelle indicate; restituisce le righe di devices toccate
export const updateDevice = (deviceID: number, name: string, usage: string | null, roomIDs: number[]): Promise<number> => (
	
	Promise.all([
			UPDATE_DEVICE_SQL,
			DELETE_DEVICES_ROOMS_SQL,
			ADD_DEVICE_ROOMS_SQL
		]
			.map((sqlFile: string) => loadQuery(sqlFile))
	)
		
		.then(([updateDeviceQuery, deleteRoomsQuery, addRoomsQuery]: string[]) => operateTransactionToDb([
			{sql: updateDeviceQuery, params: {id: deviceID, name: name, usage: usage}},
			{sql: deleteRoomsQuery, params: {ids: JSON.stringify([deviceID])}},
			{sql: addRoomsQuery, params: {id: deviceID, rooms: JSON.stringify(roomIDs)}}
		]))
		// il primo risultato è la UPDATE su devices
		.then((results: any[]) => results[0].changes)
		.catch((e: any) => {
			log('errore in updateDevice: transazione di modifica del dispositivo');
			log(e);
			return Promise.reject(e);
		})
);
