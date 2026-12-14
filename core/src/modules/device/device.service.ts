import {isTuyaConfigured, isTuyaEnabled, isTuyaUnavailableError} from './tuya/tuya.cloud';
import {
	applyTuyaReportTimes,
	getTuyaFullConfigAndStatus,
	readTuyaChannelStatus,
	readTuyaSignalStatus
} from './tuya/tuya.sdk';
import {randomUUID} from 'node:crypto';
import {
	CommissioningJob,
	CommissionMatterInput,
	DeviceType,
	DeviceCatalogItem,
	DiscoveredDevice, NetworkIdentity, NetworkServiceIdentity, ZoneType
} from './device.model';
import {
	ensureDevicePersistence, getDeviceByPhysicalId,
	getDeviceCatalog,
	getDeviceTaxonomy,
	getDeviceRowById, listDeviceRows, searchDeviceQuery,
	getLastStoricalDeviceData, eraseDevices, updateDevice
} from './device.repository';
import {matterAdapter} from './matter/matter.adapter';
import {startMatterBridge} from './matter/matter.bridge';
import {percentToMatterLevel, proposeMatterType, RVC_CLEANING_MODE_TAG, RVC_PAUSED_STATE} from './matter/matter.channels';
import {readMatterDevice} from './matter/matter.service';
import {spawn} from "node:child_process";
import { XMLParser } from "fast-xml-parser";
import {existsSync} from "node:fs";
import {readFile} from "node:fs/promises";
import {platform} from "node:os";
import {initializeDeviceMqttSubscriber} from "./mqtt/subscriber";
import {startTuyaMessageQueue} from "./tuya/tuya.queue";
import {sendTuyaCommand, startTuyaPolling} from "./tuya/tuya.polling";
import {startSolisMessageQueue} from "./solis/solis.queue";
import {applySolisStatus, isSolisAddressConfirmed, readSolisStatus} from "./solis/solis.sdk";
import {SolisStatusSnapshot} from "./solis/solis.device.model";
import {isSleepingShelly, ShellyDeviceIdentity, ShellyFamilyType} from "./shelly/shelly.device.models";
import {asArray, canonicalMac, getLastElementOr, isRecord, log, normalizedXmlText} from "../../utils/utils";
import {
	enrichShellyDevices,
	getShellyFullConfigAndStatus,
	getShellyFullStatus, readShellyChannelStatus, readShellySignalStatus
} from "./shelly";
import {getShellyGen1Status, isShellyUnavailableError, setShellyGen1Relay, setShellyLight, setShellyLightBrightness, setShellySwitch} from "./shelly/shelly.sdk";
import {deviceRowChannels, deviceRowToDeviceType, deviceRowZones} from "./device.mapper";
import {DeviceListChannel, DeviceListRow, StoricalDeviceDataRow} from './device.entity';
import {checkShellyMqttTopicPrefix} from './shelly/shelly.mqtt';
import {applyStoricalDeviceData, clearStoricalCause, markStoricalCause, StoricalCauseType} from './device.storical';
import {scenarioChannelStates, scenarioRestoreActions} from "../scenario/scenario.engine";
import {ScenarioChannelStateType, ScenarioDeviceAction, ScenarioRestoreActionType} from "../scenario/scenario.models";
import {executePromiseSequence} from "../../utils/promise-utils";
import {TuyaFamilyType, TuyaStatusSnapshot, TuyaThingModel} from './tuya/tuya.device.model';
import {
	DeviceCacheEntry,
	getDeviceFromCache,
	isDeviceCacheReady,
	listCachedDevices,
	putDeviceInCache, refreshDeviceInCache,
	removeDeviceFromCache,
	replaceDeviceCache
} from "./device.cache";
import {applyDeviceStatusSnapshot, DeviceStatusChannel, sleepingDeviceAvailability} from "./device.utils";
import {operateToDbByFile} from "../../services/database";
import {ADD_DEVICE_HARDWARE_SQL} from "./device.sql";
import {isArray} from "node:util";




export type Neighbor = {
	ip: string;
	mac: string;
};





type NmapHostIdentification = {
	ip: string;
	deviceManufacturer: string | null;
	productName: string | null;
	hostname: string | null;
	deviceType: string | null;
	operatingSystem: string | null;
	httpTitle: string | null;
	identificationSource: Exclude<NetworkIdentity["identificationSource"], "shelly-api">;
	services: NetworkServiceIdentity[];
};



const parseNmapXml = (xml: string) => {
	const parser = new XMLParser({
		ignoreAttributes: false,
		attributeNamePrefix: "",
	});
	
	const document = parser.parse(xml);
	const hosts = asArray<any>(document?.nmaprun?.host);
	
	return hosts.map(host => {
		const addresses = asArray<any>(host.address);
		const ports = asArray<any>(host.ports?.port);
		
		const ipv4 = addresses.find(address => address.addrtype === "ipv4");
		const mac = addresses.find(address => address.addrtype === "mac");
		
		return {
			ip: ipv4?.addr ?? null,
			mac: mac?.addr ?? null,
			vendor: mac?.vendor ?? null,
			status: host.status?.state ?? null,
			
			ports: ports.map(port => ({
				port: Number(port.portid),
				protocol: port.protocol,
				state: port.state?.state,
				service: port.service?.name ?? null,
			})),
		};
	});
};

const parseHttpTitle = (port: any): string | null => {
	const script = asArray<any>(port?.script)
		.find(item => item?.id === "http-title");

	if (!script) return null;

	const titleElement = asArray<any>(script.elem)
		.find(item => item?.key === "title");

	const title = normalizedXmlText(titleElement)
		?? normalizedXmlText(script.output);

	if (
		!title
		|| /^(?:Site doesn't have a title|Did not follow redirect|Error \d{3}\b)/i.test(title)
	) return null;
	return title;
};

const parseServiceCpe = (service: any): string[] => (
	asArray<any>(service?.cpe)
		.map(normalizedXmlText)
		.filter((value): value is string => value !== null)
);

const humanizeCpePart = (value: string): string => (
	value
		.replace(/\\([\\:!?*])/g, "$1")
		.replaceAll("_", " ")
);

const parseHardwareCpe = (
	cpes: string[],
): {manufacturer: string; product: string} | null => {
	for (const cpe of cpes) {
		const cpe22 = cpe.match(/^cpe:\/h:([^:]+):([^:]+)/i);
		const cpe23 = cpe.match(/^cpe:2\.3:h:([^:]+):([^:]+)/i);
		const match = cpe22 ?? cpe23;

		if (match) {
			return {
				manufacturer: humanizeCpePart(match[1]),
				product: humanizeCpePart(match[2]),
			};
		}
	}

	return null;
};

const parseNmapIdentificationXml = (xml: string): NmapHostIdentification[] => {
	const parser = new XMLParser({
		ignoreAttributes: false,
		attributeNamePrefix: "",
	});
	const document = parser.parse(xml);

	return asArray<any>(document?.nmaprun?.host)
		.map(host => {
			const addresses = asArray<any>(host.address);
			const ip = addresses.find(address => address?.addrtype === "ipv4")?.addr;

			if (typeof ip !== "string") return null;

			const hostname = asArray<any>(host.hostnames?.hostname)
				.map(item => normalizedXmlText(item?.name))
				.find((value): value is string => value !== null)
				?? null;

			const services: NetworkServiceIdentity[] = asArray<any>(host.ports?.port)
				.filter(port => port?.state?.state === "open")
				.map(port => {
					const service = port.service ?? {};
					return {
						port: Number(port.portid),
						protocol: String(port.protocol ?? "tcp"),
						name: normalizedXmlText(service.name),
						product: normalizedXmlText(service.product),
						version: normalizedXmlText(service.version),
						extraInfo: normalizedXmlText(service.extrainfo),
						hostname: normalizedXmlText(service.hostname),
						tunnel: normalizedXmlText(service.tunnel),
						deviceType: normalizedXmlText(service.devicetype),
						operatingSystem: normalizedXmlText(service.ostype),
						cpe: parseServiceCpe(service),
						httpTitle: parseHttpTitle(port),
					};
				});

			const hardware = services
				.map(service => parseHardwareCpe(service.cpe))
				.find((value): value is {manufacturer: string; product: string} => value !== null)
				?? null;
			const serviceProduct = services
				.map(service => service.product)
				.find((value): value is string => value !== null)
				?? null;
			const serviceHostname = services
				.map(service => service.hostname)
				.find((value): value is string => value !== null)
				?? null;
			const httpTitle = services
				.map(service => service.httpTitle)
				.find((value): value is string => value !== null)
				?? null;

			return {
				ip,
				deviceManufacturer: hardware?.manufacturer ?? null,
				productName: hardware?.product ?? httpTitle ?? serviceProduct,
				hostname: hostname ?? serviceHostname,
				deviceType: services
					.map(service => service.deviceType)
					.find((value): value is string => value !== null)
					?? null,
				operatingSystem: services
					.map(service => service.operatingSystem)
					.find((value): value is string => value !== null)
					?? null,
				httpTitle,
				identificationSource: hardware
					? "hardware-cpe"
					: httpTitle
						? "http-title"
						: serviceProduct
							? "service-detection"
							: null,
				services,
			} satisfies NmapHostIdentification;
		})
		.filter((value): value is NmapHostIdentification => value !== null);
};


/**
 * Wi-Fi privato
 * @param mac
 */
const isLocallyAdministeredMac = (mac: string): boolean => {
	const firstByte = Number.parseInt(mac.slice(0, 2), 16);
	return (firstByte & 0x02) !== 0;
};


let persistenceInitialization: Promise<void> | null = null;
let cachePopulationInProgressPromise: Promise<void> | null = null;
const commissioningJobs = new Map<string, CommissioningJob>();

const ensurePersistence = (): Promise<void> => {
	persistenceInitialization ??= ensureDevicePersistence();
	return persistenceInitialization;
};

export const initializeDeviceModule = (): Promise<void> => {
	return (
		ensurePersistence()
			.then(() => Promise.all([
				matterAdapter.initialize(),
				populateDeviceCache()
					// all'avvio si saltano gli Shelly a batteria: dormono, non rispondono a /shelly e farebbero partire
					// ogni volta la scansione della rete; il loro indirizzo si controlla quando pubblicano online
					.then(() => refreshMacIp(
						listCachedDevices()
							.filter((device: DeviceType) => !isSleepingShelly(parseInt(''+ (device.hardware as ShellyFamilyType).gen), device.model))
					))
					.then((devices: DeviceType[]) => initializeDeviceMqttSubscriber())
					.catch((e: any) => {
						log('errore in initializeDeviceModule: cache, controllo degli indirizzi o iscrizione MQTT');
						log(e);
						return Promise.reject(e);
					}),
				// opt-in con LIPARIOS_TUYA_MQ_TOPIC, non rifiuta mai
				startTuyaMessageQueue(),
				// opt-in con LIPARIOS_TUYA_POLL_DEVICES (dispositivi esclusi dal servizio messaggi), il primo giro dopo
				// un intervallo; non rifiuta mai
				startTuyaPolling(),
				// lettura periodica degli inverter in cache, il primo giro dopo un intervallo; non rifiuta mai
				startSolisMessageQueue()
			]))
			// il Bridge pubblica la cache già pronta e usa lo storage del controller: parte per ultimo,
			// solo se il controller è attivo; non rifiuta mai
			.then(() => matterAdapter.status().ready ? startMatterBridge(act) : undefined)
			.then(() => undefined)
			.catch((e: any) => Promise.reject(e))
	);
};

const tuyaIntegrationStatus = () => {
	// L'integrazione Tuya è opt-in e richiede credenziali di un account
	// esterno: va dichiarata non pronta senza sollevare eccezioni, altrimenti
	// una installazione priva di credenziali non riuscirebbe a elencare le
	// integrazioni disponibili.
	if (!isTuyaEnabled()) {
		return {
			id: 'tuya',
			enabled: false,
			ready: false,
			reason: 'Integrazione Tuya non abilitata: impostare LIPARIOS_TUYA_ENABLED=true'
		};
	}

	if (!isTuyaConfigured()) {
		return {
			id: 'tuya',
			enabled: true,
			ready: false,
			reason: 'Credenziali Tuya non configurate: LIPARIOS_TUYA_ACCESS_ID e LIPARIOS_TUYA_ACCESS_SECRET'
		};
	}

	return {id: 'tuya', enabled: true, ready: true, reason: null};
};

// stato di ogni integrazione, dopo aver avviato Matter se non è già partito
export const getIntegrations = () => (
	matterAdapter.initialize()
		.then(() => [
			matterAdapter.status(),
			{id: 'shelly', enabled: false, ready: false, reason: 'Adapter Shelly non ancora configurato'},
			tuyaIntegrationStatus(),
			// inverter Solis via Modbus TCP: nessuna credenziale, basta l'indirizzo alla registrazione
			{id: 'solis', enabled: true, ready: true, reason: null},
			{id: 'bluetooth', enabled: false, ready: false, reason: 'Adapter Bluetooth non ancora configurato'},
			{id: 'hisense-remotenow', enabled: false, ready: false, reason: 'Controller Hisense RemoteNow non ancora integrato nel Core'}
		])
		.catch((e: any) => {
			log('errore in getIntegrations: avvio di Matter');
			log(e);
			return Promise.reject(e);
		})
);


// riga del dispositivo e catalogo, per costruirne il DeviceType
const readDeviceRow = (
	deviceID: number | string
): Promise<{row: DeviceListRow; catalog: DeviceCatalogItem[]}> => (
	ensurePersistence()
		.then(() => Promise.all([getDeviceRowById(deviceID), getDeviceCatalog()] as const))
		.then(([row, catalog]) => (
			row
				? {row, catalog}
				: Promise.reject(new Error(`Dispositivo ${deviceID} non trovato`))
		))
		.catch((e: any) => {
			log('errore in readDeviceRow: lettura della riga e del catalogo');
			log(e);
			return Promise.reject(e);
		})
);

// Elenco letto dal database; per i dispositivi già in cache si restituisce la
// copia della cache, che contiene lo stato runtime letto dalle integrazioni.
export const listDevices = (): Promise<DeviceType[]> => (
	ensurePersistence()
		.then(() => Promise.all([listDeviceRows(), getDeviceCatalog()] as const))
		.then(([rows, catalog]) => rows.map(row => (
			getDeviceFromCache(row.id) ?? deviceRowToDeviceType(row, catalog)
		)))
		.catch((e: any) => {
			log('errore in listDevices: elenco dei dispositivi');
			log(e);
			return Promise.reject(e);
		})
);


// Parametri della ricerca come arrivano dal controller: liste come array,
// filtri assenti undefined. Per la query li traduce searchQueryParams.
export type DeviceSearchParams = {
	pageSize: number;
	pageNumber: number;
	name?: string;
	family?: string;
	model?: string;
	description?: string;
	firmware?: string;
	productName?: string;
	hostName?: string;
	ids?: string[];
	ips?: string[];
	macs?: string[];
	zones?: string[];
	channels?: string[];
	types?: string[];
	categories?: string[];
	usages?: string[];
	catalogItemIds?: string[];
	// filtri sullo stato letto a runtime: si applicano alla cache e non vanno alla query
	status?: string[];
	availability?: string[];
	lastTime?: string;
	signalStatus?: string;
	// associazione Matter: NATIVE o BRIDGED
	matter?: string;
};

const isIdList = (values?: string[]): boolean => (
	!values || values.every((value: string) => /^\d+$/.test(value))
);

const isNumberText = (value?: string): boolean => (
	value === undefined || Number.isFinite(Number(value))
);

const hasRuntimeFilters = (params: DeviceSearchParams): boolean => (
	!!params.status
	|| !!params.availability
	|| params.lastTime !== undefined
	|| params.signalStatus !== undefined
);

// Confronta il dispositivo della cache con i filtri runtime. Stato e ultima
// lettura si guardano sui canali richiesti con channels, altrimenti su tutti.
const matchesRuntimeFilters = (device: DeviceType, params: DeviceSearchParams): boolean => {
	const channelIndexes = device.channel
		.map((channelKey: string, index: number) => (
			(!params.channels || params.channels.includes(channelKey)) ? index : -1
		))
		.filter((index: number) => index >= 0);

	if (!!params.status) {
		const statusFound = channelIndexes.some((index: number) => (
			params.status!.includes(String(device.status[index]))
		));
		if (!statusFound) {
			return false;
		}
	}

	if (!!params.availability && !params.availability.includes(String(device.availability || '').toUpperCase())) {
		return false;
	}

	// nessuna lettura negli ultimi lastTime minuti: vale anche per chi non è mai stato letto
	if (params.lastTime !== undefined) {
		const readTimes = channelIndexes
			.map((index: number) => device.lastTime[index])
			.filter(readAt => readAt !== null && readAt !== undefined)
			.map(readAt => (typeof readAt === 'number') ? readAt : Date.parse(String(readAt)))
			.filter((readAt: number) => !isNaN(readAt));
		const lastRead = (readTimes.length > 0) ? Math.max(...readTimes) : null;
		if (lastRead !== null && Date.now() - lastRead < Number(params.lastTime) * 60 * 1000) {
			return false;
		}
	}

	// segnale 0 = non letto (SHELLY_SIGNAL_UNKNOWN): non supera mai la soglia
	if (params.signalStatus !== undefined) {
		if (!device.signalStatus || device.signalStatus < Number(params.signalStatus)) {
			return false;
		}
	}

	return true;
};

// lista per la query: valori separati da virgola, null se non resta nessun valore;
// accetta anche una stringa già separata da virgola
const listParam = (values?: string | string[]): string | null => {
	const list = Array.isArray(values) ? values : String(values ?? '').split(',');
	const text = list
		.map((value: string) => String(value).trim())
		.filter((value: string) => value !== '')
		.join(',');
	return text || null;
};

// Parametri di search-device.sql: ci sono tutti, a null quando il filtro manca.
// ids arriva già incrociato con il filtro sulla cache.
const searchQueryParams = (
	params: DeviceSearchParams,
	ids: string[] | undefined,
	catalog: DeviceCatalogItem[]
) => {
	const catalogItemIds = params.catalogItemIds?.map((id: string) => id.toUpperCase());
	const catalogItems = catalog.filter((item: DeviceCatalogItem) => (
		!!catalogItemIds && catalogItemIds.includes(item.id)
	));
	return {
		pageSize: params.pageSize,
		pageNumber: params.pageNumber,
		name: params.name ?? null,
		family: params.family ?? null,
		model: params.model ?? null,
		description: params.description ?? null,
		firmware: params.firmware ?? null,
		productName: params.productName ?? null,
		hostName: params.hostName ?? null,
		matter: params.matter ?? null,
		ids: listParam(ids),
		ips: listParam(params.ips),
		macs: listParam(params.macs),
		zones: listParam(params.zones),
		channels: listParam(params.channels),
		types: listParam(params.types),
		categories: listParam(params.categories),
		usages: listParam(params.usages),
		// una voce di uso vale per quell'uso, una voce di tipo per i suoi tipi compatibili
		catalogItemIds: listParam(catalogItemIds),
		catalogUsages: listParam(catalogItems
			.filter((item: DeviceCatalogItem) => item.source === 'USAGE')
			.map((item: DeviceCatalogItem) => item.id)),
		catalogTypes: listParam(catalogItems
			.filter((item: DeviceCatalogItem) => item.source === 'TYPE')
			.flatMap((item: DeviceCatalogItem) => item.compatibleTypes))
	};
};

// Ricerca dei dispositivi. I filtri sui dati salvati li applica
// search-device.sql; quelli sullo stato runtime si applicano prima alla cache e
// arrivano alla query come elenco di id, così la paginazione resta in SQL.
export const searchForDevices = (params: DeviceSearchParams): Promise<DeviceType[]> => {
	if (!isIdList(params.ids) || !isIdList(params.zones)) {
		return Promise.reject(new Error('Valore di ids o zones non valido: servono numeri separati da virgola'));
	}
	if (!isNumberText(params.lastTime) || !isNumberText(params.signalStatus)) {
		return Promise.reject(new Error('Valore di lastTime o signalStatus non valido: serve un numero'));
	}
	if (params.matter !== undefined && !['NATIVE', 'BRIDGED'].includes(params.matter.toUpperCase())) {
		return Promise.reject(new Error('Valore di matter non valido: serve NATIVE o BRIDGED'));
	}

	let ids: string[] | undefined = params.ids;
	if (hasRuntimeFilters(params)) {
		if (!isDeviceCacheReady()) {
			return Promise.reject(new Error('Stato dei dispositivi non pronto: la cache si sta ancora popolando'));
		}
		const runtimeIds = listCachedDevices()
			.filter((device: DeviceType) => matchesRuntimeFilters(device, params))
			.map((device: DeviceType) => String(device.id));
		ids = !!ids
			? ids.filter((id: string) => runtimeIds.includes(id))
			: runtimeIds;
		if (ids.length === 0) {
			return Promise.resolve([]);
		}
	}

	return (
		ensurePersistence()
			.then(() => getDeviceCatalog())
			.then((catalog: DeviceCatalogItem[]) => Promise.all([
				catalog,
				searchDeviceQuery(searchQueryParams(params, ids, catalog))
			] as const))
			.then(([catalog, rows]) => rows.map((row: DeviceListRow) => (
				getDeviceFromCache(row.id) ?? deviceRowToDeviceType(row, catalog)
			)))
			.catch((e: any) => {
				log('errore in searchForDevices: ricerca dei dispositivi');
				log(e);
				return Promise.reject(e);
			})
	);
};

export const getDeviceById = (id: number | string): Promise<DeviceType> => (
	readDeviceRow(id)
		.then(({row, catalog}) => deviceRowToDeviceType(row, catalog))
		.catch((e: any) => {
			log('errore in getDeviceById: traduzione in DeviceType');
			log(e);
			return Promise.reject(e);
		})
);

// Restituisce il dispositivo dalla cache, che ha lo stato runtime letto dalle integrazioni;
// solo se manca legge la riga dal database e la traduce in DeviceType (senza metterla in cache).
export const getDeviceFromCacheOrDb = (id: number | string): Promise<DeviceType> => {
	const cachedDevice: DeviceType | null = getDeviceFromCache(id);
	return !!cachedDevice ? Promise.resolve(cachedDevice) : getDeviceById(id);
};

// elimina i dispositivi indicati (id separati da virgola, come in deleteTimers) dal database e dalla cache e
// restituisce quanti ne ha eliminati. Timer, stanze, gruppi e scenari restano, senza quei dispositivi
export const deleteDevices = (ids: string): Promise<number> => {
	
	let deviceIDs: number[] = Array.from(new Set(
		String(ids || '')
			.split(',')
			.map((id: string) => parseInt(id.trim()))
			.filter((id: number) => Number.isInteger(id) && id > 0)
	));
	
	if( deviceIDs.length === 0 ) {
		return Promise.reject(new Error('Valore di ids non valido: servono gli id dei dispositivi da eliminare, separati da virgola'));
	}
	
	// all'avvio la cache si riempie dal database: un dispositivo eliminato in quel momento vi tornerebbe
	if( !isDeviceCacheReady() ) {
		return Promise.reject(new Error('Eliminazione non possibile, stato dei dispositivi non pronto: la cache si sta ancora popolando'));
	}
	
	return (
		eraseDevices(deviceIDs)
			.then((deletedDevices: number) => {
				
				// via dalla cache: le code dei messaggi non li aggiornano più e il Bridge Matter, che ascolta la
				// cache, toglie i loro endpoint
				deviceIDs
					.forEach((id: number) => removeDeviceFromCache(id))
				;
				
				return deletedDevices;
			})
			.catch((e: any) => {
				log(`errore in deleteDevices: eliminazione dei dispositivi ${ deviceIDs.join(',') }`);
				log(e);
				return Promise.reject(e);
			})
	);
};

// Modifica nome, stanza e voce di catalogo di un dispositivo (variante A, Vito 16/11: il tipo funzionale non cambia,
// quindi canali, binding e hardware restano). Restituisce il dispositivo aggiornato, con lo stato runtime della cache
export const editDevice = (id: number | string, device: DeviceType): Promise<DeviceType> => {
	
	let deviceID: number = parseInt(''+ id);
	let name: string = (''+ (device?.name ?? '')).trim();
	let catalogItemId: string = (''+ (device?.catalogItemId ?? '')).trim().toUpperCase();
	let typeID: string = (''+ (device?.type?.id ?? '')).trim().toUpperCase();
	let roomIDs: number[] = Array.from(new Set(
		(device?.where ?? [])
			.map((room: ZoneType) => parseInt(''+ room?.id))
			.filter((roomID: number) => Number.isInteger(roomID) && roomID > 0)
	));
	
	if( !Number.isInteger(deviceID) || deviceID < 1 ) {
		return Promise.reject(new Error(`ID dispositivo non valido: ${ id }`));
	}
	
	return (
		Promise.all([
			getDeviceFromCacheOrDb(deviceID),
			listDeviceCatalog()
		])
			.then(([currentDevice, catalog]: [DeviceType, DeviceCatalogItem[]]) => {
				
				let currentTypeID: string = (''+ currentDevice.type.id).toUpperCase();
				let catalogItem: DeviceCatalogItem | null = catalog
					.filter((item: DeviceCatalogItem) => item.id === catalogItemId)
					.reduce(getLastElementOr, null)
				;
				
				if( name === '' ) {
					return Promise.reject(new Error('Nome non valido: serve un nome non vuoto'));
				}
				
				// variante A: il tipo funzionale resta quello della registrazione
				if( typeID !== '' && typeID !== currentTypeID ) {
					return Promise.reject(new Error(`Cambio del tipo funzionale non ancora supportato: il dispositivo ${ deviceID } resta ${ currentTypeID }`));
				}
				
				if( !catalogItem ) {
					return Promise.reject(new Error(`catalogItemId non valido: ${ catalogItemId }`));
				}
				
				if( !catalogItem.compatibleTypes.includes(currentTypeID) ) {
					return Promise.reject(new Error(`Il tipo ${ currentTypeID } non è compatibile con ${ catalogItemId }`));
				}
				
				// come nella registrazione: l'uso si scrive solo per le voci per uso, quelle per tipo lo lasciano NULL
				return updateDevice(deviceID, name, catalogItem.source === 'USAGE' ? catalogItem.id : null, roomIDs);
			})
			// riletto dal database: nome, stanze, voce di catalogo e icone già risolti dal mapper
			.then(() => getDeviceById(deviceID))
			.then((savedDevice: DeviceType) => {
				
				let cachedDevice: DeviceType | null = getDeviceFromCache(deviceID);
				
				// non ancora in cache: la cache, quando si popola, lo legge dal database già modificato
				if( !cachedDevice ) {
					return savedDevice;
				}
				
				// lo stato runtime resta quello della cache; il Bridge Matter, che ascolta la cache, prende il nuovo nome
				let editedDevice: DeviceType = {
					...cachedDevice,
					name: savedDevice.name,
					where: savedDevice.where,
					catalogItemId: savedDevice.catalogItemId,
					svgIcon: savedDevice.svgIcon,
					emoj: savedDevice.emoj,
					imgIcon: savedDevice.imgIcon
				};
				refreshDeviceInCache(editedDevice);
				
				return editedDevice;
			})
			.catch((e: any) => {
				log(`errore in editDevice: modifica del dispositivo ${ id }`);
				log(e);
				return Promise.reject(e);
			})
	);
};

export const listDeviceTaxonomy = () => (
	ensurePersistence()
		.then(() => getDeviceTaxonomy())
		.catch((e: any) => {
			log('errore in listDeviceTaxonomy: lettura della tassonomia');
			log(e);
			return Promise.reject(e);
		})
);

export const listDeviceCatalog = () => (
	ensurePersistence()
		.then(() => getDeviceCatalog())
		.catch((e: any) => {
			log('errore in listDeviceCatalog: lettura del catalogo');
			log(e);
			return Promise.reject(e);
		})
);



export const discoverDevices = (timeoutSeconds?: number) => {
	const startedAt = Date.now();

	return (
		ensurePersistence()
			.then(() => matterAdapter.discover(timeoutSeconds))
			.then((devices: DiscoveredDevice[]) => ({
				discoveredAt: new Date().toISOString(),
				durationMs: Date.now() - startedAt,
				integrations: [{...matterAdapter.status(), error: null}],
				devices
			}))
			.catch((caught: unknown) => ({
				discoveredAt: new Date().toISOString(),
				durationMs: Date.now() - startedAt,
				integrations: [{
					...matterAdapter.status(),
					error: caught instanceof Error ? caught.message : String(caught)
				}],
				devices: [] as DiscoveredDevice[]
			}))
	);
};

export const startMatterCommissioning = (
	input: CommissionMatterInput | undefined
): Promise<CommissioningJob> => (
	ensurePersistence()
		.then(() => {
			if (!input) throw new Error('commissioning payload is required');
			const pairingCode = input.pairingCode?.trim();
			if (!pairingCode) throw new Error('pairingCode is required');

			const timestamp = new Date().toISOString();
			const job: CommissioningJob = {
				id: randomUUID(),
				status: 'PENDING',
				createdAt: timestamp,
				updatedAt: timestamp
			};
			commissioningJobs.set(job.id, job);

			void runMatterCommissioning(job.id, pairingCode);
			return job;
		})
		.catch((e: any) => {
			log('errore in startMatterCommissioning: avvio del commissioning');
			log(e);
			return Promise.reject(e);
		})
);

const runMatterCommissioning = (
	jobId: string,
	pairingCode: string
): Promise<void> => {
	const job = commissioningJobs.get(jobId);
	if (!job) return Promise.resolve();
	job.status = 'RUNNING';
	job.updatedAt = new Date().toISOString();

	return (
		matterAdapter.commission(pairingCode)
			.then((discovered: DiscoveredDevice) => Promise.all([
				discovered,
				matterAdapter.nodeStatus(String(discovered.matterNodeId))
			]))
			// tipo proposto alla PWA dai cluster del nodo; la registrazione resta POST /device/matter
			.then(([discovered, nodeStatus]) => {
				job.device = {...discovered, detectedDeviceType: proposeMatterType(nodeStatus.status)};
				job.status = 'COMPLETED';
			})
			.catch((error: unknown) => {
				job.status = 'FAILED';
				job.error = error instanceof Error ? error.message : String(error);
			})
			.then(() => {
				job.updatedAt = new Date().toISOString();
			})
	);
};

export const getCommissioningJob = (id: string): CommissioningJob | null => (
	commissioningJobs.get(id) ?? null
);


const runCommand = (
	command: string,
	args: string[],
): Promise<string> => {
	return new Promise<string>((resolve, reject) => {
		const child = spawn(command, args, {
			shell: false,
		});
		
		let stdout = "";
		let stderr = "";
		
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", chunk => {
			stdout += chunk;
		});
		
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", chunk => {
			stderr += chunk;
		});
		
		child.once("error", reject);
		
		child.once("close", exitCode => {
			if (exitCode !== 0) {
				reject(
					new Error(
						`${command} terminato con codice ${exitCode}: ${stderr}`,
					),
				);
				return;
			}
			
			resolve(stdout);
		});
	});
};

const normalizeMac = (mac: string): string => {
	return mac
		.split(":")
		.map(part => part.padStart(2, "0"))
		.join(":")
		.toUpperCase();
};


/**
 * Per sistemi macOS
 * @param output
 */
const parseMacOsNeighbors = (output: string): Neighbor[] => {
	const result: Neighbor[] = [];
	
	for (const line of output.split(/\r?\n/)) {
		const match = line.match(
			/^\?\s+\((\d+\.\d+\.\d+\.\d+)\)\s+at\s+([0-9a-f:]+)/i,
		);
		
		if (!match) {
			continue;
		}
		
		result.push({
			ip: match[1],
			mac: normalizeMac(match[2]),
		});
	}
	
	return result;
};


/**
 * Per sistemi Linux Ubuntu
 * @param output
 */
const parseLinuxNeighbors = (output: string): Neighbor[] => {
	const entries = JSON.parse(output) as Array<{
		dst?: string;
		lladdr?: string;
		state?: string[];
	}>;
	
	return entries
		.filter(entry => {
			return (
				typeof entry.dst === "string" &&
				typeof entry.lladdr === "string"
			);
		})
		.map(entry => ({
			ip: entry.dst!,
			mac: normalizeMac(entry.lladdr!),
		}));
};


const readNeighbors = (): Promise<Neighbor[]> => {
	const currentPlatform = platform();
	
	if (currentPlatform === "darwin") {
		return runCommand("/usr/sbin/arp", ["-an"])
			.then(parseMacOsNeighbors)
			.catch((e: any) => {
				log('errore in readNeighbors: lettura con arp su macOS');
				log(e);
				return Promise.reject(e);
			});
	}
	
	if (currentPlatform === "linux") {
		const ipCommand = existsSync("/usr/sbin/ip")
			? "/usr/sbin/ip"
			: "/usr/bin/ip";
		
		return runCommand(ipCommand, [
			"-j",
			"neigh",
			"show",
		])
			.then(parseLinuxNeighbors)
			.catch((e: any) => {
				log('errore in readNeighbors: lettura con ip neigh su Linux');
				log(e);
				return Promise.reject(e);
			});
	}
	
	return Promise.reject(
		new Error(`Sistema operativo non supportato: ${currentPlatform}`),
	);
};

// MAC di un indirizzo dalla tabella dei vicini (arp su macOS, ip neigh su Linux), null se il sistema non lo conosce:
// alla registrazione di un dispositivo appena interrogato la voce c'è, e il MAC serve poi a ritrovarlo (refreshMacIp)
export const readNeighborMac = (ip: string): Promise<string | null> => (
	readNeighbors()
		.then((neighbors: Neighbor[]) => (
			neighbors
				.filter((neighbor: Neighbor) => neighbor.ip === ip)
				.map((neighbor: Neighbor) => canonicalMac(neighbor.mac))
				.reduce(getLastElementOr, null)
		))
		.catch((e: any) => {
			log(`errore in readNeighborMac: MAC di ${ ip } non letto dalla tabella dei vicini`);
			log(e);
			return null;
		})
);



const readVendorDatabase = (): Promise<string> => {
	const candidates = [
		// macOS Intel
		"/usr/local/share/nmap/nmap-mac-prefixes",
		
		// macOS Apple Silicon/Homebrew
		"/opt/homebrew/share/nmap/nmap-mac-prefixes",
		
		// Ubuntu
		"/usr/share/nmap/nmap-mac-prefixes",
	];
	
	const databasePath = candidates.find(existsSync);
	
	if (!databasePath) {
		return Promise.reject(
			new Error("Database nmap-mac-prefixes non trovato"),
		);
	}
	
	return readFile(databasePath, "utf8");
};

const parseVendorDatabase = (
	content: string,
): Map<string, string> => {
	const vendors = new Map<string, string>();
	
	for (const line of content.split(/\r?\n/)) {
		const match = line.match(/^([0-9A-F]{6})\s+(.+)$/i);
		
		if (match) {
			vendors.set(
				match[1].toUpperCase(),
				match[2].trim(),
			);
		}
	}
	
	return vendors;
};

const HTTP_SCAN_PORTS = [
	80, 443, 3000, 5000, 8000, 8080, 8443,
].join(",");

const SERVICE_SCAN_PORTS = [
	3367, 36669, 62078, 64100,
].join(",");

const enrichNetworkIdentities = (
	identities: NetworkIdentity[],
	identifications: NmapHostIdentification[],
): NetworkIdentity[] => {
	const byIp = new Map<string, NmapHostIdentification[]>();
	for (const identification of identifications) {
		const current = byIp.get(identification.ip) ?? [];
		current.push(identification);
		byIp.set(identification.ip, current);
	}

	return identities.map(identity => {
		const matches = byIp.get(identity.ip) ?? [];
		if (matches.length === 0) return identity;

		const firstString = (
			selector: (identification: NmapHostIdentification) => string | null,
		): string | null => (
			matches
				.map(selector)
				.find((value): value is string => value !== null)
			?? null
		);
		const hardware = matches.find(item => item.identificationSource === "hardware-cpe");
		const http = matches.find(item => item.identificationSource === "http-title");
		const service = matches.find(item => item.identificationSource === "service-detection");

		return {
			...identity,
			deviceManufacturer: firstString(item => item.deviceManufacturer),
			productName: hardware?.productName
				?? http?.productName
				?? service?.productName
				?? null,
			hostname: firstString(item => item.hostname),
			deviceType: firstString(item => item.deviceType),
			operatingSystem: firstString(item => item.operatingSystem),
			httpTitle: firstString(item => item.httpTitle),
			identificationSource: hardware?.identificationSource
				?? http?.identificationSource
				?? service?.identificationSource
				?? null,
			services: matches.flatMap(item => item.services),
		};
	});
};

const runIdentificationScan = (
	label: string,
	args: string[],
): Promise<NmapHostIdentification[]> => (
	runCommand("nmap", args)
		.then(parseNmapIdentificationXml)
		.catch(error => {
			console.error(`${label} non disponibile:`, error);
			return [];
		})
);

const scanNetworkServices = (
	identities: NetworkIdentity[],
): Promise<NetworkIdentity[]> => {
	const targets = identities
		.map(identity => identity.ip)
		.filter(ip => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip));

	if (targets.length === 0) return Promise.resolve(identities);

	const commonArgs = [
		"-n",
		"-Pn",
		"-sT",
		"-T4",
		"--min-hostgroup", "64",
		"--max-retries", "0",
	];

	return Promise.all([
		runIdentificationScan("Identificazione HTTP Nmap", [
			...commonArgs,
			"--host-timeout", "3s",
			"--script-timeout", "2s",
			"--script", "http-title",
			"-p", HTTP_SCAN_PORTS,
			"-oX", "-",
			...targets,
		]),
		runIdentificationScan("Service detection Nmap", [
			...commonArgs,
			"-sV",
			"--version-intensity", "2",
			"--host-timeout", "6s",
			"-p", SERVICE_SCAN_PORTS,
			"-oX", "-",
			...targets,
		]),
	])
		.then(([httpIdentifications, serviceIdentifications]) => (
			enrichNetworkIdentities(
				identities,
				[...httpIdentifications, ...serviceIdentifications],
			)
		))
		.catch((e: any) => {
			log('errore in scanNetworkServices: identificazione dei servizi');
			log(e);
			return Promise.reject(e);
		});
};




export const scanLocalNetwork =
	(): Promise<NetworkIdentity[]> => {
		
		// Stimola la risoluzione ARP/neighbor senza port scan.
		return runCommand("nmap", [
			"-sn",
			"-n",
			"-T5",
			"--max-retries", "0",
			"--host-timeout", "2s",
			"192.168.1.0/24",
		])
			.then(() => {
				return Promise.all([
					readNeighbors(),
					readVendorDatabase(),
				]);
			})
			.then(([neighbors, vendorDatabase]) => {
				const vendors = parseVendorDatabase(vendorDatabase);
				const unique = new Map<string, NetworkIdentity>();
				
				for (const neighbor of neighbors) {
					if (!neighbor.ip.startsWith("192.168.1.")) {
						continue;
					}

					const lastOctet = Number(neighbor.ip.split(".")[3]);
					if (
						lastOctet < 1
						|| lastOctet > 254
						|| neighbor.mac === "FF:FF:FF:FF:FF:FF"
					) {
						continue;
					}
					
					const prefix = neighbor.mac
						.replaceAll(":", "")
						.slice(0, 6);
					
					const privateMac = isLocallyAdministeredMac(neighbor.mac);
					
					unique.set(neighbor.ip, {
						ip: neighbor.ip,
						mac: neighbor.mac,
						vendor: privateMac
							? null
							: vendors.get(prefix) ?? null,
						privateMac,
						deviceManufacturer: null,
						productName: null,
						hostname: null,
						deviceType: null,
						operatingSystem: null,
						httpTitle: null,
						identificationSource: null,
						shelly: null,
						services: [],
					});
				}
				
				return [...unique.values()]
					.sort((left, right) => {
						const leftParts = left.ip.split(".").map(Number);
						const rightParts = right.ip.split(".").map(Number);
						for (let index = 0; index < 4; index += 1) {
							if (leftParts[index] !== rightParts[index]) {
								return leftParts[index] - rightParts[index];
							}
						}
						return 0;
					});
			})
			.then(scanNetworkServices)
			.then(enrichShellyDevices)
			
			
			.then((result: NetworkIdentity[]) => {
				const identified = result.filter(item => item.identificationSource !== null).length;
				log(`Scansione rete completata: ${result.length} dispositivi, ${identified} identificati`);
				return result;
			})
			.catch((e: any) => {
				log('errore in scanLocalNetwork: scansione della rete');
				log(e);
				return Promise.reject(e);
			});
		
	};


const shellyAvailabilityAfterError = (error: unknown): string => (
	isShellyUnavailableError(error) ? 'OFFLINE' : 'ERROR'
);

const applyShellyStatus = (
	device: DeviceType,
	channels: DeviceStatusChannel[],
	status: unknown,
	readAt: number | string
): DeviceType => (
	applyDeviceStatusSnapshot(
		device,
		channels,
		status,
		readAt,
		readShellyChannelStatus
	)
);

// applica al dispositivo configurazione e stato letti dal cloud Tuya: canali, lastTime dei
// data point e segnale; l'availability resta quella nota (usata all'avvio e in refreshDeviceStatus)
const applyTuyaConfigAndStatus = (
	device: DeviceType,
	row: DeviceListRow,
	configAndStatus: {config: TuyaThingModel; status: TuyaStatusSnapshot; lastReadAt: number}
): DeviceType => {
	const channels = deviceRowChannels(row);
	const updatedDevice = applyTuyaReportTimes(
		applyDeviceStatusSnapshot(
			device,
			channels,
			configAndStatus.status,
			configAndStatus.lastReadAt,
			readTuyaChannelStatus
		),
		channels,
		configAndStatus.status,
		configAndStatus.lastReadAt
	);
	return {
		...updatedDevice,
		signalStatus: readTuyaSignalStatus(configAndStatus.status),
		hardware: {
			...updatedDevice.hardware,
			config: configAndStatus.config,
			status: configAndStatus.status
		}
	};
};

// Shelly di prima generazione alimentato da rete: stato da /status (formato Gen1), OFFLINE se non risponde
const readShellyGen1Device = (device: DeviceType, row: DeviceListRow): Promise<DeviceType> => (
	getShellyGen1Status(device.ip)
		.then((statusSnapshot: Record<string, unknown> | null) => {
			
			if( !statusSnapshot ) {
				return {...device, availability: 'OFFLINE'};
			}
			
			let updatedDevice: DeviceType = applyDeviceStatusSnapshot(
				device,
				deviceRowChannels(row),
				statusSnapshot,
				Date.now(),
				readShellyChannelStatus
			);
			
			return {
				...updatedDevice,
				availability: 'ONLINE',
				signalStatus: readShellySignalStatus(statusSnapshot),
				hardware: {...updatedDevice.hardware, status: statusSnapshot}
			} as DeviceType;
		})
		.catch((e: any) => {
			log(`errore in readShellyGen1Device: stato del dispositivo ${ device.id }`);
			log(e);
			return Promise.reject(e);
		})
);

// inverter Solis: valori correnti via Modbus, OFFLINE se non risponde
const readSolisDevice = (device: DeviceType, row: DeviceListRow): Promise<DeviceType> => (
	readSolisStatus(device.ip)
		.then((snapshot: SolisStatusSnapshot) => applySolisStatus(device, deviceRowChannels(row), snapshot, Date.now()))
		.catch((e: any) => {
			log(`errore in readSolisDevice: inverter del dispositivo ${ device.id } non letto, segnato OFFLINE`);
			log(e);
			return {...device, availability: 'OFFLINE'} as DeviceType;
		})
);

const enrichPersistedDevice = (
	device: DeviceType,
	row: DeviceListRow,
	catalog: DeviceCatalogItem[]
): Promise<DeviceType> => {
	const integration = row.integration.toLowerCase().trim();

	// Tuya si legge dal cloud solo se l'integrazione è attiva; un errore lascia il dispositivo
	// come nel database, con l'availability ricavata dall'errore
	if (integration === 'tuya') {
		if (!isTuyaEnabled() || !isTuyaConfigured()) {
			return Promise.resolve(device);
		}
		return (
			getTuyaFullConfigAndStatus(row.externalId)
				.then(configAndStatus => applyTuyaConfigAndStatus(device, row, configAndStatus))
				.catch((error: unknown) => {
					log(`errore in enrichPersistedDevice: lettura dello stato Tuya del dispositivo ${device.id}`);
					log(error);
					return {
						...device,
						availability: isTuyaUnavailableError(error) ? 'OFFLINE' : 'ERROR'
					};
				})
		);
	}

	// nodo Matter nativo: stato dal controller, che va avviato prima di cercare il nodo
	if (integration === 'matter') {
		return (
			matterAdapter.initialize()
				.then(() => readMatterDevice(device, deviceRowChannels(row)))
				.catch((e: any) => {
					log(`errore in enrichPersistedDevice: lettura del nodo Matter del dispositivo ${device.id}`);
					log(e);
					return {...device, availability: 'ERROR'};
				})
		);
	}

	if( integration === 'solis' ) {
		return readSolisDevice(device, row);
	}
	
	if (integration !== 'shelly') {
		return Promise.resolve(device);
	}

	// Shelly di prima generazione: chi dorme ha lo stato solo dalla coda MQTT, gli altri si leggono da /status
	if( isSleepingShelly(row.generation, row.model) ) {
		return Promise.resolve({...device, availability: sleepingDeviceAvailability(device, Date.now())});
	}
	if( row.generation === 1 ) {
		return readShellyGen1Device(device, row);
	}

	return getShellyFullConfigAndStatus(device.ip)
		.then(configAndStatus => {
			checkShellyMqttTopicPrefix(
				device,
				catalog.find((item: DeviceCatalogItem) => item.id === device.catalogItemId),
				configAndStatus.config?.MQTT
			);
			
			const updatedDevice = applyShellyStatus(
				device,
				deviceRowChannels(row),
				configAndStatus.status,
				configAndStatus.lastReadAt
			);
			
			// questo processo fa si che un dato refreshato ma non valido non sovrascrivo un dato vecchio ma valido
			const previousStatus = isRecord(device.hardware.status)
				? device.hardware.status
				: {};
			
			const mergedStatus = {...configAndStatus.status};
			
			Object.entries(configAndStatus.status).forEach(([key, newValue]) => {
				const isMissing =
					newValue === null
					|| (
						isRecord(newValue)
						&& Object.keys(newValue).length === 0
					);
				
				if (
					isMissing
					&& Object.prototype.hasOwnProperty.call(previousStatus, key)
				) {
					mergedStatus[key] = previousStatus[key];
				}
			});

			return {
				...updatedDevice,
				availability: 'ONLINE',
				signalStatus: readShellySignalStatus(configAndStatus.status),
				hardware: {
					...updatedDevice.hardware,
					config: configAndStatus.config,
					// status: configAndStatus.status,
					status: mergedStatus
				}
			};
		})
		.catch((error: unknown) => {
			const availability = shellyAvailabilityAfterError(error);
			const detail = error instanceof Error
				? error.message
				: String(error);

			console.error(
				`Lettura RPC Shelly ${device.id} non riuscita: ${detail}`
			);

			return {
				...device,
				availability
			};
		});
};

// Riprende dalla cache del momento i campi che cambiano solo con la modifica del dispositivo e delle stanze (nome,
// stanze, voce di catalogo e icone). Va chiamata nello stesso passo che scrive in cache un dispositivo letto prima
// di un'attesa (rete, cloud, controller), così non riporta indietro una modifica arrivata nel frattempo
const withLatestEdit = (device: DeviceType): DeviceType => {
	
	let latestDevice: DeviceType | null = getDeviceFromCache(device.id);
	
	if( !latestDevice ) {
		return device;
	}
	
	return {
		...device,
		name: latestDevice.name,
		where: latestDevice.where,
		catalogItemId: latestDevice.catalogItemId,
		svgIcon: latestDevice.svgIcon,
		emoj: latestDevice.emoj,
		imgIcon: latestDevice.imgIcon
	};
};

export const refreshDeviceStatus = (
	deviceID: number | string
): Promise<DeviceType> => (
	readDeviceRow(deviceID)
		.then(({row, catalog}) => {
			const device = getDeviceFromCache(deviceID)
				?? deviceRowToDeviceType(row, catalog);
			
			log('refreshDeviceStatus | device preso');
			log(device);
			
			const integration = row.integration.toLowerCase().trim();

			switch (integration) {
				case 'shelly':
					// prima generazione: dorme, si restituisce lo stato ricevuto dalla coda MQTT
					// con la disponibilità ricavata dall'ultima misura
					if( isSleepingShelly(row.generation, row.model) ) {
						let sleepingDevice: DeviceType = {...device, availability: sleepingDeviceAvailability(device, Date.now())};
						refreshDeviceInCache(sleepingDevice);
						return sleepingDevice;
					}
					// prima generazione alimentata da rete: stato da /status
					if( row.generation === 1 ) {
						return readShellyGen1Device(device, row)
							.then((gen1Device: DeviceType) => {
								let latestDevice: DeviceType = withLatestEdit(gen1Device);
								refreshDeviceInCache(latestDevice);
								return latestDevice;
							})
							.catch((e: any) => {
								log(`errore in refreshDeviceStatus: stato dello Shelly Gen1 ${ device.id }`);
								log(e);
								return Promise.reject(e);
							});
					}
					return (
						refreshMacIp([device])
							
							// Un guasto della riconciliazione non deve impedire la
							// lettura: si prosegue sull'ultimo indirizzo conosciuto.
							.catch((error: unknown) => {
								console.error(
									'Riconciliazione indirizzo non riuscita',
									error
								);
								return [device];
							})
							
							.then(([reconciled]) => (
								getShellyFullStatus(reconciled.ip)
							.then(status => {
								log('uscita di getShellyFullStatus');
								const updatedDevice = applyShellyStatus(
											reconciled,
									deviceRowChannels(row),
									status,
									Date.now()
								);
								const cachedDevice: DeviceType = withLatestEdit({
									...updatedDevice,
									availability: 'ONLINE',
									signalStatus: readShellySignalStatus(status),
									hardware: {
										...updatedDevice.hardware,
										status
									}
								});
								
								log('device aggiornato');
								log(updatedDevice);
								
								putDeviceInCache(
									row.externalId,
									cachedDevice
								);
								
								log('device messo in cache');
								
								return cachedDevice;
							})
							.catch((error: unknown) => {
								
								log(`siamo in catch uscito da getShellyFullStatus dentro refreshDeviceStatus`);
								log(error);
								
								const unavailableDevice: DeviceType = withLatestEdit({
											...reconciled,
									availability: shellyAvailabilityAfterError(error)
								});
	
								putDeviceInCache(
									row.externalId,
									unavailableDevice
								);
	
								return unavailableDevice;
							})
						))
					);

				case 'tuya':
					// Tuya si legge dal cloud: niente riconciliazione dell'indirizzo e niente MQTT,
					// quindi la cache non ha un id MQTT. L'availability resta quella nota: il campo
					// `online` del cloud non dice se il sensore a batteria è raggiungibile.
					return (
						getTuyaFullConfigAndStatus(row.externalId)
							.then(configAndStatus => {
								const cachedDevice: DeviceType = withLatestEdit(applyTuyaConfigAndStatus(device, row, configAndStatus));

								refreshDeviceInCache(cachedDevice);

								return cachedDevice;
							})
							.catch((error: unknown) => {
								log('errore in refreshDeviceStatus: lettura dello stato dal cloud Tuya');
								log(error);

								const unavailableDevice: DeviceType = withLatestEdit({
									...device,
									availability: isTuyaUnavailableError(error) ? 'OFFLINE' : 'ERROR'
								});

								refreshDeviceInCache(unavailableDevice);

								return unavailableDevice;
							})
					);

				case 'matter':
					// ultimo stato ricevuto dal controller; readMatterDevice non rifiuta mai
					return (
						readMatterDevice(device, deviceRowChannels(row))
							.then((matterDevice: DeviceType) => {
								let cachedDevice: DeviceType = withLatestEdit(matterDevice);
								refreshDeviceInCache(cachedDevice);
								return cachedDevice;
							})
							.catch((e: any) => {
								log(`errore in refreshDeviceStatus: aggiornamento in cache del dispositivo Matter ${deviceID}`);
								log(e);
								return Promise.reject(e);
							})
					);

				case 'solis':
					// lettura Modbus dal vivo; readSolisDevice non rifiuta mai
					return (
						readSolisDevice(device, row)
							.then((solisDevice: DeviceType) => {
								let cachedDevice: DeviceType = withLatestEdit(solisDevice);
								refreshDeviceInCache(cachedDevice);
								return cachedDevice;
							})
							.catch((e: any) => {
								log(`errore in refreshDeviceStatus: aggiornamento in cache dell'inverter Solis ${deviceID}`);
								log(e);
								return Promise.reject(e);
							})
					);
				
				default:
					return Promise.reject(
						new Error(
							`Aggiornamento status non ancora disponibile per l'integrazione ${integration}`
						)
					);
			}
		})
		.catch((e: any) => {
			log('errore in refreshDeviceStatus: aggiornamento dello stato');
			log(e);
			return Promise.reject(e);
		})
);

const deviceToCacheEntry = (
	device: DeviceType
): DeviceCacheEntry => {
	
	
	
	switch (device.family.toLowerCase() ) {
		// Tuya si legge dal cloud, Matter dal controller e Solis via Modbus: nessun id MQTT
		case 'tuya':
		case 'matter':
		case 'solis':
			return {
				device,
				mqttDeviceId: null
			};
		case 'shelly':
			break;
	}

	const hardware = device.hardware as {id?: number | string};
	const mqttDeviceId = String(hardware.id ?? '').trim();

	if (!mqttDeviceId) {
		throw new Error(
			`Identificativo MQTT mancante per il dispositivo ${device.id}`
		);
	}

	return {
		device,
		mqttDeviceId
	};
};


// storico dei canali per l'avvio: un errore di lettura si registra e la cache si popola senza storico
const readLastStoricalDeviceData = (): Promise<StoricalDeviceDataRow[]> => (
	getLastStoricalDeviceData()
		.then((rows: StoricalDeviceDataRow[]) => rows)
		.catch((e: any) => {
			log('errore in readLastStoricalDeviceData: storico non letto, cache senza ultimi valori');
			log(e);
			return [];
		})
);

export const populateDeviceCache = (): Promise<void> => {
	if (cachePopulationInProgressPromise) {
		return cachePopulationInProgressPromise;
	}

	const population = ensurePersistence()
		.then(() => Promise.all([listDeviceRows(), getDeviceCatalog(), readLastStoricalDeviceData()] as const))
		// l'ultimo valore dello storico va in cache prima della lettura dal vivo, che lo sovrascrive se riesce
		.then(([rows, catalog, storicalRows]) => Promise.all(
			rows.map(row => enrichPersistedDevice(
				applyStoricalDeviceData(deviceRowToDeviceType(row, catalog), storicalRows),
				row,
				catalog
			))
		))
		.then(devices => {
			replaceDeviceCache(
				devices.map(device => deviceToCacheEntry(device))
			);

			log(`Cache dispositivi pronta: ${devices.length} dispositivi`);
		})
		.catch((e: any) => {
			log('errore in populateDeviceCache: popolamento della cache');
			log(e);
			return Promise.reject(e);
		});

	cachePopulationInProgressPromise = population.finally(() => {
		cachePopulationInProgressPromise = null;
	});

	return cachePopulationInProgressPromise;
};




// controllo economico dell'indirizzo noto, per famiglia: lo Shelly dichiara il proprio MAC in /shelly,
// l'inverter Solis il numero di serie via Modbus (il dongle non ha HTTP)
const isKnownAddressConfirmed = (family: string, ip: string, externalId: string, mac: string): Promise<boolean> => {

	if( family === 'solis' ) {
		return isSolisAddressConfirmed(ip, externalId);
	}

	return fetch(`http://${ ip }/shelly`, {
		headers: {accept: 'application/json'},
		signal: AbortSignal.timeout(2000)
	})
		.then((response: Response) => response.ok ? response.json() : null)
		.then((identity: any) => canonicalMac(''+ (identity?.mac ?? '')) === mac)
		.catch((e: any) => {
			log(`errore in isKnownAddressConfirmed: identità dello Shelly ${ externalId } non letta a ${ ip }`);
			log(e);
			return false;
		})
	;
};

/**
 * Verifica la coppia MAC - IP e, quando l'indirizzo è cambiato, aggiorna
 * device_hardware e la cache.
 *
 * Riceve i dispositivi da controllare, così ogni chiamante li seleziona come
 * preferisce; senza argomenti controlla l'intera cache. Restituisce gli stessi
 * dispositivi nello stesso ordine, con l'indirizzo riconciliato, così la catena
 * del chiamante può proseguire sull'IP valido.
 */
export const refreshMacIp = (
	devices?: DeviceType[]
): Promise<DeviceType[]> => {
	
	const devicesToCheck = devices ?? listCachedDevices();
	const reconciledById = new Map<string, DeviceType>();
	
	// Uno stesso hardware può alimentare più dispositivi logici: l'indirizzo si
	// controlla una volta sola e si aggiornano tutti i dispositivi collegati.
	const hardwareGroups = new Map<string, {
		externalId: string;
		family: string;
		mac: string;
		ip: string;
		devices: DeviceType[];
	}>();
	
	devicesToCheck.forEach(device => {
		const family = String(device.family ?? '').trim().toLowerCase();
		const externalId = String(device.hardware?.id ?? '').trim();
		const mac = canonicalMac(String(device.mac ?? ''));
		const ip = String(device.ip ?? '').trim();
		
		// Senza identità stabile o senza indirizzo non c'è nulla da riconciliare.
		// Si riconciliano gli Shelly e gli inverter Solis, gli unici letti all'indirizzo della LAN.
		if (family !== 'shelly' && family !== 'solis') return;
		if (!externalId || !mac || !ip) return;
		
		const group = hardwareGroups.get(externalId)
			?? {externalId, family, mac, ip, devices: []};
		
		group.devices.push(device);
		hardwareGroups.set(externalId, group);
	});
	
	if (hardwareGroups.size === 0) return Promise.resolve(devicesToCheck);
	
	// 1) Controllo economico: si interroga l'indirizzo conosciuto e si confronta
	//    il MAC dichiarato dal dispositivo con quello persistito.
	return Promise.all(
			Array.from(hardwareGroups.values()).map(group => (
				isKnownAddressConfirmed(group.family, group.ip, group.externalId, group.mac)
					.then((addressConfirmed: boolean) => ({group, addressConfirmed}))
					.catch((e: any) => {
						log(`errore in refreshMacIp: controllo dell'indirizzo di ${ group.externalId }`);
						log(e);
						return {group, addressConfirmed: false};
					})
			))
		)
		
		.then(checks => (
			checks
				.filter(check => !check.addressConfirmed)
				.map(check => check.group)
		))
		
		// 2) La scansione si paga soltanto se almeno un indirizzo non è più valido.
		.then(groupsToRelocate => {
			if (groupsToRelocate.length === 0) return Promise.resolve();
			
			return scanLocalNetwork()
				.then(identities => {
					const ipByMac = new Map<string, string>();
					
					identities.forEach(identity => {
						const mac = canonicalMac(identity.mac);
						if (mac) ipByMac.set(mac, identity.ip);
					});
					
					return Promise.all(
							groupsToRelocate.map(group => {
								const newIp = ipByMac.get(group.mac);
								
								// Dispositivo spento o fuori rete: si conserva
								// l'ultimo indirizzo conosciuto.
								if (!newIp || newIp === group.ip) {
									console.error(
										`Indirizzo non aggiornato per ${group.externalId}: `
										+ `MAC ${group.mac} non trovato in rete`
									);
									return Promise.resolve();
								}
								
								const timestamp = new Date().toISOString();
								
								// L'UPSERT esistente aggiorna last_known_address; gli
								// altri campi opzionali restano quelli persistiti
								// grazie alle COALESCE, quindi si passa null senza
								// sovrascrivere dati buoni con dati di cache.
								return operateToDbByFile(
									ADD_DEVICE_HARDWARE_SQL,
									{
										family: group.family,
										integration: group.family,
										externalId: group.externalId,
										mac: null,
										model: null,
										generation: null,
										lastKnownAddress: newIp,
										firmware: null,
										productName: null,
										hostName: null,
										createdAt: timestamp,
										updatedAt: timestamp
									}
								)
									.then(() => {
										group.devices.forEach(device => {
											const reconciled = {...device, ip: newIp};
											
											refreshDeviceInCache(reconciled);
											reconciledById.set(
												String(device.id),
												reconciled
											);
										});
										
										log(
											`Indirizzo aggiornato per ${group.externalId}: `
											+ `${group.ip} -> ${newIp}`
										);
									})
									.catch((e: any) => {
										log('errore in refreshMacIp: salvataggio del nuovo indirizzo');
										log(e);
										return Promise.reject(e);
									});
							})
						)
						.then(() => undefined)
						.catch((e: any) => {
							log('errore in refreshMacIp: aggiornamento degli indirizzi');
							log(e);
							return Promise.reject(e);
						});
				})
				.catch((e: any) => {
					log('errore in refreshMacIp: scansione per i MAC non confermati');
					log(e);
					return Promise.reject(e);
				});
		})
		
		.then(() => devicesToCheck.map(device => (
			reconciledById.get(String(device.id)) ?? device
		)))
		.catch((e: any) => {
			log('errore in refreshMacIp: riconciliazione degli indirizzi');
			log(e);
			return Promise.reject(e);
		});
};


// Ultimo dei dispositivi logici collegati all'hardware con questo
// identificativo fisico (per gli Shelly è l'id MQTT); null se non è registrato.
export const retrieveDeviceByPhysicalId = (
	physicalDeviceId: string | number
): Promise<DeviceType> => (
	ensurePersistence()
		.then(() => Promise.all([
			getDeviceByPhysicalId(physicalDeviceId),
			getDeviceCatalog()
		] as const))
		.then(([rows, catalog]) => rows.map(row => deviceRowToDeviceType(row, catalog)))
		.then((rows: DeviceType[]) => rows.reduce(getLastElementOr, null))
		.catch((e: any) => {
			log('errore in retrieveDeviceByPhysicalId: traduzione in DeviceType');
			log(e);
			return Promise.reject(e);
		})
);

// Riallinea il campo where dei dispositivi in cache dopo una modifica alle stanze:
// rilegge solo le zone dal database, lo stato runtime resta quello della cache.
export const refreshAllDeviceZonesInCache = (): Promise<void> => (
	ensurePersistence()
		.then(() => listDeviceRows())
		.then((rows: DeviceListRow[]) => {
			rows.forEach((row: DeviceListRow) => {
				const cachedDevice = getDeviceFromCache(row.id);
				if (cachedDevice) {
					refreshDeviceInCache({...cachedDevice, where: deviceRowZones(row)});
				}
			});
		})
		.catch((e: any) => {
			log('errore in refreshAllDeviceZonesInCache: lettura delle zone');
			log(e);
			return Promise.reject(e);
		})
);


// Riallinea il where in cache dei soli dispositivi indicati, rileggendo le loro
// zone dal database; lo stato runtime resta quello della cache.
export const refreshDeviceZonesInCache = (deviceIds: (number | string)[]): Promise<void> => {
	const ids = Array.from(new Set(
		deviceIds.map(id => String(id).trim()).filter(id => id !== '')
	));
	
	return (
		ensurePersistence()
			.then(() => Promise.all(ids.map(id => getDeviceRowById(id))))
			.then(rows => {
				rows.forEach(row => {
					const cachedDevice = row ? getDeviceFromCache(row.id) : null;
					if (row && cachedDevice) {
						refreshDeviceInCache({...cachedDevice, where: deviceRowZones(row)});
					}
				});
			})
			.catch((e: any) => {
				log('errore in refreshDeviceZonesInCache: lettura delle zone');
				log(e);
				return Promise.reject(e);
			})
	);
};

// id dei dispositivi che la cache vede ancora nella stanza indicata: servono per
// riallineare anche quelli appena tolti, senza rileggere la stanza dal database.
export const cachedDeviceIdsInZone = (zoneId: number | string): string[] => (
	listCachedDevices()
		.filter((device: DeviceType) => (
			(device.where ?? []).some((zone: ZoneType) => String(zone.id) === String(zoneId))
		))
		.map((device: DeviceType) => String(device.id))
);




// componente del vendor (es. switch:0) del canale indicato con la chiave del DeviceType (es. output),
// letto dai canali del dispositivo nel database: i nomi del vendor non escono dal Core.
// Tuya non ha componenti: il canale si individua con il `code` del data point (vendorProperty, es. Power)
const resolveVendorComponent = (deviceID: number | string, channel: string): Promise<string> => {
	const requested: string = String(channel || '').trim();

	return (
		getDeviceRowById(deviceID)
			.then((row: DeviceListRow | null) => {
				if( !row ) {
					return Promise.reject(new Error(`Dispositivo ${deviceID} non trovato`));
				}
				const found: DeviceListChannel | undefined = deviceRowChannels(row)
					.find((item: DeviceListChannel) => item.channelKey === requested);
				let component: string = found?.vendorComponent || found?.vendorProperty || '';
				return !!component
					? component
					: Promise.reject(new Error(`Canale ${requested || '-'} non valido per il dispositivo ${deviceID}`));
			})
			.catch((e: any) => {
				log(`errore in resolveVendorComponent: dispositivo ${deviceID}, canale ${requested || '-'}`);
				log(e);
				return Promise.reject(e);
			})
	);
};

// esegue un'azione TIPO:VALORE su un canale di un attuatore (rotta delle azioni e timer).
// Il canale è la chiave del DeviceType (es. output), tradotta qui nel componente del vendor.
// Per ora POWER:ON / POWER:OFF su Shelly (switch:N, light:N, relay<N> dei Gen1), sui nodi Matter nativi e su Tuya (canale output), SET:<percentuale>
// sulla luminosità dei dimmer Shelly e Matter, SET:<valore> sulle impostazioni Tuya (climatizzatore), SET su cleaning e mode dei
// robot Matter; il resto è rifiutato con un errore
// azione su un canale del dispositivo; il comando e cause (timer o scenario) vanno nello storico con il cambio di stato
// che ne segue.
// Uno Shelly irraggiungibile può aver cambiato indirizzo: il comando si ripete una volta dopo refreshMacIp
export const act = (deviceID: number | string, channel: string, action: string, cause?: StoricalCauseType): Promise<any> => (
	getDeviceFromCacheOrDb(deviceID)
		.then((device: DeviceType) => {
			const category: string = String(device.category?.id || '');
			if( category !== 'ACTUATOR' && category !== 'SENSOR_ACTUATOR' ) {
				return Promise.reject(new Error(`Dispositivo ${deviceID} non compatibile con le azioni: categoria ${category || '-'}`));
			}
			return Promise.all([device, resolveVendorComponent(deviceID, channel)] as const);
		})
		.then(([device, component]) => {
			const family: string = String(device.family || '').toLowerCase().trim();
			const type: string = action.split(':')[0].trim().toUpperCase();
			const value: string = String(action.split(':')[1] || '').trim().toUpperCase();
			const switchChannel = /^switch:(\d+)$/.exec(component);
			const lightChannel = /^light:(\d+)$/.exec(component);
			const gen1RelayChannel = /^relay(\d+)$/.exec(component);
			let percent: number = parseInt(value);
			
			log('azione di '+ device.name);
			log(`family ${ family }`);
			log(`type ${ type }`);
			log(`value ${ value }`);
			log(`component`);
			log(`${ component }`);
			
			// la causa si registra prima del comando: il cambio di stato può arrivare dalla coda prima della risposta.
			// Anche senza timer né scenario (rotta delle azioni, bridge Matter), così lo storico riceve il comando
			markStoricalCause(deviceID, channel, action, cause ?? {timer: null, scenario: null}, Date.now());

			// la luminosità accende o spegne anche l'uscita dello stesso componente (Light.Set con on, moveToLevelWithOnOff):
			// anche il canale output riceve la causa, con l'azione che ne risulta
			if( type === 'SET' && channel === 'brightness' && device.channel.indexOf('output') >= 0 ) {
				markStoricalCause(deviceID, 'output', percent > 0 ? 'POWER:ON' : 'POWER:OFF', cause ?? {timer: null, scenario: null}, Date.now());
			}

			// la luminosità è una percentuale intera da 0 a 100, per tutte le integrazioni
			if( type === 'SET' && channel === 'brightness' && (!/^\d+$/.test(value) || percent > 100) ) {
				return Promise.reject(new Error(`Luminosità non valida: ${value || '-'} (attesa una percentuale da 0 a 100)`));
			}

			if( family === 'shelly' && type === 'POWER' && (value === 'ON' || value === 'OFF') && !!switchChannel ) {
				return setShellySwitch(device.ip, parseInt(switchChannel[1]), value === 'ON');
			}
			// Shelly di prima generazione (es. EM): relè relay<N>, comandato con /relay/<N>?turn=on|off
			if( family === 'shelly' && type === 'POWER' && (value === 'ON' || value === 'OFF') && !!gen1RelayChannel ) {
				return setShellyGen1Relay(device.ip, parseInt(gen1RelayChannel[1]), value === 'ON');
			}
			// dimmer Shelly: accensione e luminosità sullo stesso componente light:N
			if( family === 'shelly' && type === 'POWER' && (value === 'ON' || value === 'OFF') && !!lightChannel ) {
				return setShellyLight(device.ip, parseInt(lightChannel[1]), value === 'ON');
			}
			if( family === 'shelly' && type === 'SET' && channel === 'brightness' && !!lightChannel ) {
				return setShellyLightBrightness(device.ip, parseInt(lightChannel[1]), percent);
			}
			// nodo Matter nativo: il componente è il numero dell'endpoint con il cluster OnOff
			if( family === 'matter' && type === 'POWER' && (value === 'ON' || value === 'OFF') && /^\d+$/.test(component) ) {
				return matterAdapter.setOnOff(String((device.hardware as {id?: unknown}).id), parseInt(component), value === 'ON');
			}
			// dimmer Matter: SET:<0-100> sul canale brightness, il componente è l'endpoint con LevelControl
			if( family === 'matter' && type === 'SET' && channel === 'brightness' && /^\d+$/.test(component) ) {
				return matterAdapter.setLevel(String((device.hardware as {id?: unknown}).id), parseInt(component), percentToMatterLevel(percent));
			}
			// robot Matter: cleaning e mode tradotti nei comandi dei cluster dei robot, con lo stato del nodo in cache.
			// SET:true su cleaning riprende la pulizia in pausa (resume) o la avvia con il modo Cleaning del Run Mode,
			// SET:false la mette in pausa; SET:chargego su mode lo manda alla base (goHome, come a fine slot del timer),
			// SET:<etichetta> cambia il modo di pulizia del Clean Mode. Il componente è l'endpoint del robot
			if( family === 'matter' && type === 'SET' && ['cleaning', 'mode'].includes(channel) && /^\d+$/.test(component) ) {
				
				let nodeID: string = ''+ (device.hardware as {id?: unknown}).id;
				let endpointNumber: number = parseInt(component);
				let robotStatus: Record<string, any> = ((device.hardware as {status?: Record<string, any>}).status ?? {})[component] ?? {};
				let setting: string = String(action.split(':')[1] || '').trim();
				let cleanModes: any[] = robotStatus.rvcCleanMode?.supportedModes ?? [];
				
				let cleaningMode: any = (robotStatus.rvcRunMode?.supportedModes ?? [])
					.filter((mode: any) => (mode.modeTags ?? []).some((tag: any) => tag.value === RVC_CLEANING_MODE_TAG))
					.reduce(getLastElementOr, null)
				;
				
				let cleanMode: any = cleanModes
					.filter((mode: any) => mode.label === setting)
					.reduce(getLastElementOr, null)
				;
				
				if( channel === 'cleaning' && value === 'FALSE' ) {
					return matterAdapter.command(nodeID, endpointNumber, 'rvcOperationalState', 'pause');
				}
				
				if( channel === 'cleaning' && value === 'TRUE' && robotStatus.rvcOperationalState?.operationalState === RVC_PAUSED_STATE ) {
					return matterAdapter.command(nodeID, endpointNumber, 'rvcOperationalState', 'resume');
				}
				
				if( channel === 'cleaning' && value === 'TRUE' && !!cleaningMode ) {
					return matterAdapter.command(nodeID, endpointNumber, 'rvcRunMode', 'changeToMode', {newMode: cleaningMode.mode});
				}
				
				if( channel === 'cleaning' && value === 'TRUE' ) {
					return Promise.reject(new Error(`Il robot Matter ${deviceID} non ha il modo Cleaning nel Run Mode: la pulizia non si può avviare`));
				}
				
				if( channel === 'cleaning' ) {
					return Promise.reject(new Error(`Valore ${setting || '-'} non valido per cleaning del robot Matter ${deviceID}: ammessi true, false`));
				}
				
				if( value === 'CHARGEGO' ) {
					return matterAdapter.command(nodeID, endpointNumber, 'rvcOperationalState', 'goHome');
				}
				
				if( !!cleanMode ) {
					return matterAdapter.command(nodeID, endpointNumber, 'rvcCleanMode', 'changeToMode', {newMode: cleanMode.mode});
				}
				
				return Promise.reject(new Error(`Valore ${setting || '-'} non valido per mode del robot Matter ${deviceID}: ammessi chargego, ${cleanModes.map((mode: any) => mode.label).join(', ')}`));
			}
			// Tuya: accensione sul data point booleano del canale (es. Power del climatizzatore), inviata dal cloud;
			// la cache prende subito il valore inviato, anche per i dispositivi esclusi dal servizio messaggi
			if( family === 'tuya' && type === 'POWER' && (value === 'ON' || value === 'OFF') && channel === 'output' ) {
				return sendTuyaCommand(''+ (device.hardware as {id?: unknown}).id, {[component]: value === 'ON'});
			}
			// Tuya: impostazioni sul data point del canale (SET:26 sulla temperatura, SET:cold sul modo, SET:2 sulle alette,
			// SET:true sull'avvio del robot), controllate con il thing model in cache: un valore dell'enum, true o false, oppure
			// un numero fra min e max riportato allo scale
			if( family === 'tuya' && type === 'SET' ) {
				let definition: TuyaThingModel[string] | undefined = ((device.hardware as TuyaFamilyType).config ?? {})[component];
				let setting: string = String(action.split(':')[1] || '').trim();
				let rawNumber: number = Math.round(parseFloat(setting) * Math.pow(10, definition?.scale ?? 0));
				
				if( !definition || !definition.writable ) {
					return Promise.reject(new Error(`Canale ${channel} non valido per le impostazioni del dispositivo Tuya ${deviceID}: data point ${component || '-'} assente o non scrivibile`));
				}
				if( definition.type === 'enum' && !(definition.range ?? []).includes(setting) ) {
					return Promise.reject(new Error(`Valore ${setting || '-'} non valido per ${channel}: ammessi ${(definition.range ?? []).join(', ')}`));
				}
				if( definition.type === 'bool' && setting !== 'true' && setting !== 'false' ) {
					return Promise.reject(new Error(`Valore ${setting || '-'} non valido per ${channel}: ammessi true, false`));
				}
				if( definition.type === 'value' && !Number.isFinite(rawNumber) ) {
					return Promise.reject(new Error(`Valore ${setting || '-'} non valido per ${channel}: atteso un numero`));
				}
				if( definition.type === 'value' && definition.min !== null && rawNumber < definition.min ) {
					return Promise.reject(new Error(`Valore ${setting} non valido per ${channel}: minimo ${definition.min / Math.pow(10, definition.scale)}`));
				}
				if( definition.type === 'value' && definition.max !== null && rawNumber > definition.max ) {
					return Promise.reject(new Error(`Valore ${setting} non valido per ${channel}: massimo ${definition.max / Math.pow(10, definition.scale)}`));
				}
				if( definition.type === 'enum' ) {
					return sendTuyaCommand(''+ (device.hardware as {id?: unknown}).id, {[component]: setting});
				}
				if( definition.type === 'bool' ) {
					return sendTuyaCommand(''+ (device.hardware as {id?: unknown}).id, {[component]: setting === 'true'});
				}
				if( definition.type === 'value' ) {
					return sendTuyaCommand(''+ (device.hardware as {id?: unknown}).id, {[component]: rawNumber});
				}
			}
			return Promise.reject(new Error(`Azione ${action} non gestita: integrazione ${family || '-'}, canale ${channel || '-'}`));
		})
		.then((result: any) => result)
		.catch((e: any) => {
			clearStoricalCause(deviceID, channel);
			if( channel === 'brightness' ) {
				clearStoricalCause(deviceID, 'output');
			}
			log(`errore in act: dispositivo ${deviceID}, canale ${channel || '-'}, azione ${action}`);
			log(e);

			if( !isShellyUnavailableError(e) ) {
				return Promise.reject(e);
			}

			// Shelly irraggiungibile: il router può avergli dato un altro indirizzo. refreshMacIp lo ritrova con il MAC e
			// aggiorna database e cache; il comando si ripete una volta sola, se l'indirizzo è diverso da quello fallito
			return (
				getDeviceFromCacheOrDb(deviceID)
					.then((device: DeviceType) => refreshMacIp([device]))
					.then((devices: DeviceType[]) => {

						let reconciledIP: string = ''+ devices.reduce(getLastElementOr, null)?.ip;

						if( reconciledIP === e.ip ) {
							return Promise.reject(e);
						}

						log(`act: dispositivo ${deviceID} passato da ${e.ip} a ${reconciledIP}, nuovo tentativo di ${action}`);
						return act(deviceID, channel, action, cause);
					})
					.catch((retryError: any) => {
						log(`errore in act: riconciliazione dell'indirizzo e nuovo tentativo, dispositivo ${deviceID}, canale ${channel || '-'}, azione ${action}`);
						log(retryError);
						return Promise.reject(retryError);
					})
			);
		})
);

// azione con ritardo e durata facoltativi, in secondi (Vito, 05/11): POWER:ON;delay=30;duration=60. Dopo delay esegue
// il comando, dopo duration riporta il canale allo stato di prima con la regola dell'uscita degli scenari
// (scenarioRestoreActions). I comandi in attesa stanno solo in memoria: nessuno li annulla e il riavvio li perde
export const scheduleAction = (deviceID: number | string, channel: string, action: string, cause?: StoricalCauseType): Promise<any> => {
	
	let command: string = action.split(';')[0].trim();
	let delay: number = 0;
	let duration: number = 0;
	
	// delay=30;duration=60 dopo il comando
	action
		.split(';')
		.forEach((option: string) => {
			
			let name: string = option.split('=')[0].trim().toLowerCase();
			let seconds: number = parseInt(''+ option.split('=')[1]) || 0;
			
			if( name === 'delay' ) {
				delay = seconds;
			}
			
			if( name === 'duration' ) {
				duration = seconds;
			}
		})
	;
	
	// ritardo: alla scadenza il comando riparte con la sola durata; intanto si risponde subito
	if( delay > 0 ) {
		
		setTimeout(
			() => {
				scheduleAction(deviceID, channel, command +';duration='+ duration, cause)
					.then((result: any) => result)
					.catch((e: any) => {
						log(`errore in scheduleAction: comando ${command} dopo ${delay} secondi, dispositivo ${deviceID}, canale ${channel}`);
						log(e);
						return null;
					})
				;
			},
			delay * 1000
		);
		
		return Promise.resolve(null);
	}
	
	// senza durata è un comando come gli altri
	if( duration <= 0 ) {
		return act(deviceID, channel, command, cause);
	}
	
	// stato dei canali prima del comando, come all'ingresso di uno scenario: per la luminosità di un dimmer anche quello
	// dell'uscita, che il comando accende. L'azione ha solo i campi che scenarioChannelStates legge
	let states: ScenarioChannelStateType[] =
		scenarioChannelStates([], [{device: {id: deviceID}, channel: {name: channel}, action: command} as ScenarioDeviceAction])
	;

	return (
		act(deviceID, channel, command, cause)
			.then((result: any) => {

				// fine della durata: lo stato di prima torna solo nei canali che hanno ancora il valore messo dal comando, in
				// ordine inverso (per un dimmer prima la luminosità, poi lo spegnimento)
				setTimeout(
					() => {

						let restoreActions: ScenarioRestoreActionType[] = scenarioRestoreActions(states);

						executePromiseSequence(
							restoreActions
								.map((restoreAction: ScenarioRestoreActionType) => () => act(restoreAction.deviceID, restoreAction.channel, restoreAction.action, cause))
						)
							.then((results: PromiseSettledResult<unknown>[]) => {
								results
									.forEach((restoreResult: PromiseSettledResult<unknown>, index: number) => {
										if( restoreResult.status === 'rejected' ) {
											log(`errore in scheduleAction: ritorno allo stato di prima dopo ${duration} secondi, dispositivo ${deviceID}, canale ${restoreActions[index].channel}`);
											log(restoreResult.reason);
										}
									})
								;
							})
							.catch((e: any) => {
								log(`errore in scheduleAction: sequenza dei ritorni allo stato di prima, dispositivo ${deviceID}, canale ${channel}`);
								log(e);
							})
						;
					},
					duration * 1000
				);
				
				return result;
			})
			.catch((e: any) => {
				log(`errore in scheduleAction: comando ${command} con durata di ${duration} secondi, dispositivo ${deviceID}, canale ${channel}`);
				log(e);
				return Promise.reject(e);
			})
	);
};


